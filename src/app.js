const express = require('express');
const path = require('path');
const cors = require('cors');
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const dns = require('node:dns');
require('dotenv').config();

// Forzar DNS públicos (soluciona el error querySrv ECONNREFUSED)
dns.setServers(['8.8.8.8', '1.1.1.1']);

const app = express();
const PORT = process.env.PORT || 3000;
const DOMINIO = (process.env.DOMINIO_INSTITUCIONAL || '@certus.edu.pe').toLowerCase();
const TOTAL_CURSOS = 3;

// Correos con rol de gestor/administrador (se pueden cambiar con la variable ADMIN_EMAILS en Render)
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'admin@certus.edu.pe')
    .split(',')
    .map((correo) => correo.trim().toLowerCase())
    .filter(Boolean);

// Clave para firmar las sesiones. Si falta, se genera una al arrancar (las sesiones se pierden al reiniciar).
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) {
    console.warn('Aviso: define JWT_SECRET en las variables de entorno para mantener las sesiones estables.');
}
const TOKEN_TTL_SEG = 2 * 60 * 60; // las sesiones duran 2 horas

// Render funciona detrás de un proxy: necesario para leer la IP real del cliente
app.set('trust proxy', 1);
app.disable('x-powered-by');

// --- Middlewares de seguridad ---
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    next();
});
app.use(cors({ origin: process.env.CORS_ORIGIN || false })); // el front se sirve desde el mismo dominio
app.use(express.json({ limit: '10kb' }));

// Servir archivos estáticos (HTML, CSS, JS del cliente) desde la carpeta 'public'
app.use(express.static(path.join(__dirname, '../public')));

// --- Modelo de Usuario en MongoDB ---
const usuarioSchema = new mongoose.Schema(
    {
        nombre: { type: String, required: true, trim: true, maxlength: 80 },
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        passwordHash: { type: String, required: true },
        rol: { type: String, enum: ['docente', 'admin'], default: 'docente' },
        cursosAprobados: { type: Number, default: 0 },
        totalCursos: { type: Number, default: TOTAL_CURSOS },
        progreso: { type: Number, default: 0 }
    },
    { timestamps: true }
);

const Usuario = mongoose.model('Usuario', usuarioSchema);

// --- Utilidades de contraseña, rol y datos ---
function hashearPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function verificarPassword(password, almacenado) {
    const [salt, hashOriginal] = (almacenado || '').split(':');
    if (!salt || !hashOriginal) return false;
    const hashBuffer = crypto.scryptSync(password, salt, 64);
    const originalBuffer = Buffer.from(hashOriginal, 'hex');
    if (hashBuffer.length !== originalBuffer.length) return false;
    return crypto.timingSafeEqual(hashBuffer, originalBuffer);
}

// Hash de relleno: el login tarda lo mismo exista o no el correo
const HASH_RELLENO = hashearPassword(crypto.randomBytes(8).toString('hex'));

function determinarRol(email) {
    return ADMIN_EMAILS.includes(email) ? 'admin' : 'docente';
}

function derivarNombreDesdeCorreo(email) {
    return email
        .split('@')[0]
        .split('.')
        .filter(Boolean)
        .map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1).toLowerCase())
        .join(' ');
}

// Solo acepta texto: evita que lleguen objetos (por ejemplo { "$ne": null }) a las consultas de MongoDB
function texto(valor) {
    return typeof valor === 'string' ? valor : '';
}

function correoValido(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.endsWith(DOMINIO);
}

function usuarioPublico(doc) {
    const total = doc.totalCursos || TOTAL_CURSOS;
    const aprobados = Math.min(doc.cursosAprobados || 0, total);

    return {
        id: doc._id,
        nombre: doc.nombre,
        email: doc.email,
        rol: doc.rol,
        cursosAprobados: aprobados,
        totalCursos: total,
        progreso: Math.round((aprobados / total) * 100)
    };
}

// --- Sesiones: token firmado con HMAC-SHA256 (formato JWT) ---
function firmarToken(payload) {
    const cabecera = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const cuerpo = Buffer.from(
        JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEG })
    ).toString('base64url');
    const firma = crypto.createHmac('sha256', JWT_SECRET).update(`${cabecera}.${cuerpo}`).digest('base64url');
    return `${cabecera}.${cuerpo}.${firma}`;
}

function verificarToken(token) {
    const partes = (token || '').split('.');
    if (partes.length !== 3) return null;

    const [cabecera, cuerpo, firma] = partes;
    const esperada = crypto.createHmac('sha256', JWT_SECRET).update(`${cabecera}.${cuerpo}`).digest();
    const recibida = Buffer.from(firma, 'base64url');
    if (recibida.length !== esperada.length || !crypto.timingSafeEqual(recibida, esperada)) return null;

    try {
        const payload = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
        if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch {
        return null;
    }
}

function requiereAuth(req, res, next) {
    const cabecera = req.headers.authorization || '';
    const token = cabecera.startsWith('Bearer ') ? cabecera.slice(7) : '';
    const payload = verificarToken(token);

    if (!payload) {
        return res.status(401).json({ mensaje: 'Sesión no válida o expirada. Inicia sesión nuevamente.' });
    }
    req.usuario = payload;
    next();
}

function requiereAdmin(req, res, next) {
    requiereAuth(req, res, () => {
        if (req.usuario.rol !== 'admin') {
            return res.status(403).json({ mensaje: 'No tienes permisos para realizar esta acción.' });
        }
        next();
    });
}

// --- Límite de intentos fallidos de login (por IP y correo) ---
const MAX_INTENTOS = 5;
const VENTANA_MS = 10 * 60 * 1000;
const intentosLogin = new Map();

function estaBloqueado(clave) {
    const registro = intentosLogin.get(clave);
    if (!registro) return false;
    if (Date.now() > registro.expira) {
        intentosLogin.delete(clave);
        return false;
    }
    return registro.cuenta >= MAX_INTENTOS;
}

function registrarFallo(clave) {
    const ahora = Date.now();
    const registro = intentosLogin.get(clave);
    if (!registro || ahora > registro.expira) {
        intentosLogin.set(clave, { cuenta: 1, expira: ahora + VENTANA_MS });
    } else {
        registro.cuenta += 1;
    }
}

// --- Rutas del API ---
app.get('/api/status', (req, res) => {
    res.json({
        status: 'OK',
        mensaje: 'Servidor de Capacitación CERTUS funcionando al 100%',
        baseDeDatos: mongoose.connection.readyState === 1 ? 'conectada' : 'desconectada'
    });
});

// Registrar nuevo usuario @certus.edu.pe en MongoDB
app.post('/api/registro', async (req, res) => {
    try {
        const nombreLimpio = texto(req.body.nombre).trim();
        const email = texto(req.body.email).trim().toLowerCase();
        const password = texto(req.body.password);

        if (!email || !password) {
            return res.status(400).json({ mensaje: 'Completa todos los campos.' });
        }

        if (!correoValido(email)) {
            return res.status(400).json({ mensaje: `Usa tu correo institucional (${DOMINIO}).` });
        }

        if (password.length < 6 || password.length > 100) {
            return res.status(400).json({ mensaje: 'La contraseña debe tener entre 6 y 100 caracteres.' });
        }

        if (nombreLimpio.length > 80) {
            return res.status(400).json({ mensaje: 'El nombre no puede superar los 80 caracteres.' });
        }

        const existe = await Usuario.findOne({ email });
        if (existe) {
            return res.status(409).json({ mensaje: 'Ese correo institucional ya está registrado.' });
        }

        const nuevoUsuario = await Usuario.create({
            nombre: nombreLimpio || derivarNombreDesdeCorreo(email),
            email,
            passwordHash: hashearPassword(password),
            rol: determinarRol(email),
            cursosAprobados: 0,
            totalCursos: TOTAL_CURSOS,
            progreso: 0
        });

        return res.status(201).json({
            mensaje: 'Usuario registrado correctamente en MongoDB.',
            usuario: usuarioPublico(nuevoUsuario)
        });
    } catch (err) {
        console.error('Error en /api/registro:', err);
        return res.status(500).json({ mensaje: 'Error interno al registrar el usuario.' });
    }
});

// Iniciar sesión validando contra MongoDB y entregar un token de sesión
app.post('/api/login', async (req, res) => {
    try {
        const email = texto(req.body.email).trim().toLowerCase();
        const password = texto(req.body.password);

        if (!email || !password) {
            return res.status(400).json({ mensaje: 'Completa todos los campos.' });
        }

        if (!correoValido(email)) {
            return res.status(400).json({ mensaje: `Usa tu correo institucional (${DOMINIO}).` });
        }

        const clave = `${req.ip}|${email}`;
        if (estaBloqueado(clave)) {
            return res
                .status(429)
                .json({ mensaje: 'Demasiados intentos fallidos. Espera 10 minutos e inténtalo de nuevo.' });
        }

        const usuario = await Usuario.findOne({ email });
        const passwordOk = verificarPassword(password, usuario ? usuario.passwordHash : HASH_RELLENO);

        if (!usuario || !passwordOk) {
            registrarFallo(clave);
            return res.status(401).json({ mensaje: 'Correo o contraseña incorrectos.' });
        }

        intentosLogin.delete(clave);
        const token = firmarToken({ id: String(usuario._id), email: usuario.email, rol: usuario.rol });

        return res.json({
            mensaje: 'Inicio de sesión exitoso.',
            usuario: usuarioPublico(usuario),
            token
        });
    } catch (err) {
        console.error('Error en /api/login:', err);
        return res.status(500).json({ mensaje: 'Error interno al iniciar sesión.' });
    }
});

// Perfil del usuario con sesión iniciada (lo usa el panel del docente)
app.get('/api/perfil', requiereAuth, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.usuario.id)) {
            return res.status(401).json({ mensaje: 'Sesión no válida.' });
        }
        const usuario = await Usuario.findById(req.usuario.id);
        if (!usuario) {
            return res.status(404).json({ mensaje: 'Tu cuenta ya no existe.' });
        }
        return res.json({ usuario: usuarioPublico(usuario) });
    } catch (err) {
        console.error('Error en /api/perfil:', err);
        return res.status(500).json({ mensaje: 'Error al obtener el perfil.' });
    }
});

// Listar docentes registrados desde MongoDB (solo gestor)
app.get('/api/docentes', requiereAdmin, async (req, res) => {
    try {
        const usuarios = await Usuario.find({ rol: 'docente' }).sort({ createdAt: -1 });
        return res.json({ docentes: usuarios.map(usuarioPublico) });
    } catch (err) {
        console.error('Error en /api/docentes:', err);
        return res.status(500).json({ mensaje: 'Error al obtener los docentes.' });
    }
});

// Actualizar los cursos aprobados de un docente (solo gestor)
app.patch('/api/docentes/:id/cursos', requiereAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ mensaje: 'ID de docente no válido.' });
        }

        const cantidad = Number(req.body.cursosAprobados);
        if (!Number.isInteger(cantidad)) {
            return res.status(400).json({ mensaje: 'La cantidad de cursos aprobados no es válida.' });
        }

        const docente = await Usuario.findOne({ _id: id, rol: 'docente' });
        if (!docente) {
            return res.status(404).json({ mensaje: 'El docente no existe.' });
        }

        if (cantidad < 0 || cantidad > docente.totalCursos) {
            return res
                .status(400)
                .json({ mensaje: `Los cursos aprobados deben estar entre 0 y ${docente.totalCursos}.` });
        }

        docente.cursosAprobados = cantidad;
        docente.progreso = Math.round((cantidad / docente.totalCursos) * 100);
        await docente.save();

        return res.json({ mensaje: 'Avance actualizado.', docente: usuarioPublico(docente) });
    } catch (err) {
        console.error('Error en PATCH /api/docentes/:id/cursos:', err);
        return res.status(500).json({ mensaje: 'Error al actualizar el avance.' });
    }
});

// Eliminar un docente por ID desde MongoDB (solo gestor; las cuentas de gestor no se pueden borrar)
app.delete('/api/docentes/:id', requiereAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ mensaje: 'ID de docente no válido.' });
        }

        const usuario = await Usuario.findById(id);
        if (!usuario) {
            return res.status(404).json({ mensaje: 'El docente no existe o ya fue eliminado.' });
        }

        if (usuario.rol === 'admin') {
            return res.status(403).json({ mensaje: 'Las cuentas de gestor no se pueden eliminar.' });
        }

        await usuario.deleteOne();
        return res.json({ mensaje: 'Docente eliminado correctamente.', id: usuario._id });
    } catch (err) {
        console.error('Error en DELETE /api/docentes/:id:', err);
        return res.status(500).json({ mensaje: 'Error al eliminar el docente.' });
    }
});

// Cualquier otra ruta /api responde en JSON
app.use('/api', (req, res) => {
    res.status(404).json({ mensaje: 'Ruta no encontrada.' });
});

// Conectar a MongoDB y luego iniciar el servidor
mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => {
        console.log('Conectado a MongoDB Atlas');
        app.listen(PORT, () => {
            console.log(`Servidor corriendo en el puerto ${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Error al conectar con MongoDB:', err.message);
        process.exit(1);
    });