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
const DOMINIO = '@certus.edu.pe';

// Middlewares
app.use(cors());
app.use(express.json());

// Servir archivos estáticos (HTML, CSS, JS del cliente) desde la carpeta 'public'
app.use(express.static(path.join(__dirname, '../public')));

// --- Modelo de Usuario en MongoDB ---
const usuarioSchema = new mongoose.Schema(
    {
        nombre: { type: String, required: true, trim: true },
        email: { type: String, required: true, unique: true, lowercase: true, trim: true },
        passwordHash: { type: String, required: true },
        rol: { type: String, enum: ['docente', 'admin'], default: 'docente' },
        cursosAprobados: { type: Number, default: 0 },
        totalCursos: { type: Number, default: 3 },
        progreso: { type: Number, default: 0 }
    },
    { timestamps: true }
);

const Usuario = mongoose.model('Usuario', usuarioSchema);

// --- Utilidades de contraseña y rol ---
function hashearPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function verificarPassword(password, almacenado) {
    const [salt, hashOriginal] = almacenado.split(':');
    if (!salt || !hashOriginal) return false;
    const hashBuffer = crypto.scryptSync(password, salt, 64);
    const originalBuffer = Buffer.from(hashOriginal, 'hex');
    if (hashBuffer.length !== originalBuffer.length) return false;
    return crypto.timingSafeEqual(hashBuffer, originalBuffer);
}

function determinarRol(email) {
    return email.includes('admin') || email.includes('gestor') ? 'admin' : 'docente';
}

function derivarNombreDesdeCorreo(email) {
    return email
        .split('@')[0]
        .split('.')
        .filter(Boolean)
        .map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1).toLowerCase())
        .join(' ');
}

function usuarioPublico(doc) {
    const total = doc.totalCursos || 3;
    const aprobados = doc.cursosAprobados || 0;
    const progresoCalculado =
        typeof doc.progreso === 'number' && doc.progreso > 0
            ? doc.progreso
            : Math.round((aprobados / total) * 100);

    return {
        id: doc._id,
        nombre: doc.nombre,
        email: doc.email,
        rol: doc.rol,
        cursosAprobados: aprobados,
        totalCursos: total,
        progreso: progresoCalculado
    };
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
        const nombreLimpio = (req.body.nombre || '').trim();
        const email = (req.body.email || '').trim().toLowerCase();
        const password = req.body.password || '';

        if (!email || !password) {
            return res.status(400).json({ mensaje: 'Completa todos los campos.' });
        }

        if (!email.endsWith(DOMINIO)) {
            return res.status(400).json({ mensaje: `Usa tu correo institucional (${DOMINIO}).` });
        }

        if (password.length < 6) {
            return res.status(400).json({ mensaje: 'La contraseña debe tener al menos 6 caracteres.' });
        }

        const existe = await Usuario.findOne({ email });
        if (existe) {
            return res.status(409).json({ mensaje: 'Ese correo institucional ya está registrado.' });
        }

        const rol = determinarRol(email);
        const nombre = nombreLimpio || derivarNombreDesdeCorreo(email);

        const nuevoUsuario = await Usuario.create({
            nombre,
            email,
            passwordHash: hashearPassword(password),
            rol,
            cursosAprobados: 0,
            totalCursos: 3,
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

// Iniciar sesión validando contra MongoDB
app.post('/api/login', async (req, res) => {
    try {
        const email = (req.body.email || '').trim().toLowerCase();
        const password = req.body.password || '';

        if (!email || !password) {
            return res.status(400).json({ mensaje: 'Completa todos los campos.' });
        }

        if (!email.endsWith(DOMINIO)) {
            return res.status(400).json({ mensaje: `Usa tu correo institucional (${DOMINIO}).` });
        }

        const usuario = await Usuario.findOne({ email });
        if (!usuario || !verificarPassword(password, usuario.passwordHash)) {
            return res.status(401).json({ mensaje: 'Correo o contraseña incorrectos.' });
        }

        return res.json({
            mensaje: 'Inicio de sesión exitoso.',
            usuario: usuarioPublico(usuario)
        });
    } catch (err) {
        console.error('Error en /api/login:', err);
        return res.status(500).json({ mensaje: 'Error interno al iniciar sesión.' });
    }
});

// Listar usuarios/docentes registrados desde MongoDB para el Panel del Gestor
app.get('/api/docentes', async (req, res) => {
    try {
        const usuarios = await Usuario.find({ rol: 'docente' }).sort({ createdAt: -1 });
        return res.json({ docentes: usuarios.map(usuarioPublico) });
    } catch (err) {
        console.error('Error en /api/docentes:', err);
        return res.status(500).json({ mensaje: 'Error al obtener los docentes.' });
    }
});

// Eliminar un docente por ID desde MongoDB
app.delete('/api/docentes/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ mensaje: 'ID de docente no válido.' });
        }

        const eliminado = await Usuario.findByIdAndDelete(id);
        if (!eliminado) {
            return res.status(404).json({ mensaje: 'El docente no existe o ya fue eliminado.' });
        }

        return res.json({ mensaje: 'Docente eliminado correctamente.', id: eliminado._id });
    } catch (err) {
        console.error('Error en DELETE /api/docentes/:id:', err);
        return res.status(500).json({ mensaje: 'Error al eliminar el docente.' });
    }
});

// Conectar a MongoDB y luego iniciar el servidor
mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => {
        console.log('Conectado a MongoDB Atlas');
        app.listen(PORT, () => {
            console.log(`Servidor corriendo en http://localhost:${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Error al conectar con MongoDB:', err.message);
        process.exit(1);
    });