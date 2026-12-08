// Cursos del programa de capacitación (el avance de cada docente indica cuántos ya aprobó, en este orden)
const CATALOGO_CURSOS = [
    "Metodologías Ágiles y Scrum",
    "Herramientas Digitales para el Aula",
    "Evaluación por Competencias"
];

// --- Sesión ---
function leerUsuario() {
    try {
        return JSON.parse(localStorage.getItem("usuario"));
    } catch {
        return null;
    }
}

function obtenerToken() {
    return localStorage.getItem("token");
}

function cerrarSesion() {
    localStorage.removeItem("usuario");
    localStorage.removeItem("token");
    window.location.href = "index.html";
}

// fetch que envía el token de sesión; si la sesión expiró, vuelve al login
async function apiFetch(url, opciones = {}) {
    const headers = { ...(opciones.headers || {}), Authorization: `Bearer ${obtenerToken()}` };
    const resp = await fetch(url, { ...opciones, headers });

    if (resp.status === 401) {
        alert("Tu sesión expiró. Inicia sesión nuevamente.");
        cerrarSesion();
    }
    return resp;
}

document.addEventListener("DOMContentLoaded", () => {
    const DOMINIO = "@certus.edu.pe";

    // --- 0. Protección de los paneles: solo entra quien tenga sesión y el rol correcto ---
    const rolRequerido = document.body.dataset.rol;
    if (rolRequerido) {
        const usuarioActual = leerUsuario();
        if (!obtenerToken() || !usuarioActual || usuarioActual.rol !== rolRequerido) {
            cerrarSesion();
            return;
        }
    }

    const btnCerrarSesion = document.getElementById("btnCerrarSesion");
    if (btnCerrarSesion) {
        btnCerrarSesion.addEventListener("click", (e) => {
            e.preventDefault();
            cerrarSesion();
        });
    }

    // --- 1. Registro de usuario institucional en MongoDB ---
    const registroForm = document.getElementById("registroForm");
    if (registroForm) {
        const mensajeRegistro = document.getElementById("mensajeRegistro");
        const btnRegistrar = document.getElementById("btnRegistrar");

        registroForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            mensajeRegistro.textContent = "";

            const nombre = document.getElementById("regNombre").value.trim();
            const email = document.getElementById("regEmail").value.trim().toLowerCase();
            const password = document.getElementById("regPassword").value;

            if (!email || !password) {
                mensajeRegistro.textContent = "Completa todos los campos.";
                return;
            }

            if (!email.endsWith(DOMINIO)) {
                mensajeRegistro.textContent = `Usa tu correo institucional (${DOMINIO}).`;
                return;
            }

            if (password.length < 6) {
                mensajeRegistro.textContent = "La contraseña debe tener al menos 6 caracteres.";
                return;
            }

            try {
                if (btnRegistrar) btnRegistrar.disabled = true;
                const resp = await fetch("/api/registro", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ nombre, email, password })
                });
                const data = await resp.json();

                if (!resp.ok) {
                    mensajeRegistro.textContent = data.mensaje || "No se pudo completar el registro.";
                    return;
                }

                mensajeRegistro.textContent = "Registro exitoso. Redirigiendo al inicio de sesión...";
                setTimeout(() => {
                    window.location.href = "index.html";
                }, 900);
            } catch (err) {
                mensajeRegistro.textContent = "Error de conexión con el servidor.";
            } finally {
                if (btnRegistrar) btnRegistrar.disabled = false;
            }
        });
    }

    // --- 2. Inicio de sesión institucional contra MongoDB ---
    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
        const mensaje = document.getElementById("mensaje");
        const btnIngresar = document.getElementById("btnIngresar");

        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            mensaje.textContent = "";

            const email = document.getElementById("email").value.trim().toLowerCase();
            const password = document.getElementById("password").value;

            if (!email || !password) {
                mensaje.textContent = "Completa todos los campos.";
                return;
            }

            if (!email.endsWith(DOMINIO)) {
                mensaje.textContent = `Usa tu correo institucional (${DOMINIO}).`;
                return;
            }

            try {
                if (btnIngresar) btnIngresar.disabled = true;
                const resp = await fetch("/api/login", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email, password })
                });
                const data = await resp.json();

                if (!resp.ok) {
                    mensaje.textContent = data.mensaje || "Credenciales inválidas.";
                    return;
                }

                localStorage.setItem("usuario", JSON.stringify(data.usuario));
                localStorage.setItem("token", data.token);
                window.location.href =
                    data.usuario.rol === "admin"
                        ? "dashboard-admin.html"
                        : "dashboard-docente.html";
            } catch (err) {
                mensaje.textContent = "Error de conexión con el servidor.";
            } finally {
                if (btnIngresar) btnIngresar.disabled = false;
            }
        });
    }

    // --- 3. Mostrar / ocultar contraseña (login) ---
    const btnTogglePassword = document.getElementById("togglePassword");
    if (btnTogglePassword) {
        const inputPassword = document.getElementById("password");

        btnTogglePassword.addEventListener("click", () => {
            const mostrar = inputPassword.type === "password";

            inputPassword.type = mostrar ? "text" : "password";
            btnTogglePassword.classList.toggle("activo", mostrar);
            btnTogglePassword.setAttribute("aria-pressed", String(mostrar));
            btnTogglePassword.setAttribute(
                "aria-label",
                mostrar ? "Ocultar contraseña" : "Mostrar contraseña"
            );
            inputPassword.focus();
        });
    }

    // --- 4. Panel del gestor: carga dinámica, avance de cursos, eliminación, filtro y exportación ---
    const buscador = document.getElementById("buscarDocente");
    const tabla = document.getElementById("tablaDocentes");
    const cuerpoTabla = document.getElementById("cuerpoTablaDocentes");

    if (buscador && tabla && cuerpoTabla) {
        const contador = document.getElementById("contadorDocentes");
        const sinResultados = document.getElementById("sinResultados");
        const btnExportar = document.getElementById("btnExportar");
        let docentesCargados = [];

        const normalizar = (texto) =>
            (texto || "")
                .toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "");

        function filtrarDocentes() {
            const termino = normalizar(buscador.value.trim());
            const filas = Array.from(cuerpoTabla.querySelectorAll("tr[data-id]"));
            let visibles = 0;

            filas.forEach((fila) => {
                const docente = normalizar(fila.cells[0]?.textContent);
                const correo = normalizar(fila.cells[1]?.textContent);
                const coincide = docente.includes(termino) || correo.includes(termino);

                fila.hidden = !coincide;
                if (coincide) visibles++;
            });

            if (contador) {
                contador.textContent = `Mostrando ${visibles} de ${filas.length}`;
            }
            if (sinResultados) {
                sinResultados.hidden = filas.length > 0 && visibles !== 0;
            }
        }

        async function eliminarDocente(id, nombreDocente) {
            const confirmar = window.confirm(`¿Eliminar a "${nombreDocente}" de la base de datos?`);
            if (!confirmar) return;

            try {
                const resp = await apiFetch(`/api/docentes/${encodeURIComponent(id)}`, {
                    method: "DELETE"
                });
                const data = await resp.json();

                if (!resp.ok) {
                    alert(data.mensaje || "No se pudo eliminar el registro.");
                    return;
                }

                await cargarDocentes();
            } catch (err) {
                alert("Error de conexión al intentar eliminar el docente.");
            }
        }

        async function actualizarCursos(id, nuevaCantidad) {
            try {
                const resp = await apiFetch(`/api/docentes/${encodeURIComponent(id)}/cursos`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ cursosAprobados: nuevaCantidad })
                });
                const data = await resp.json();

                if (!resp.ok) {
                    alert(data.mensaje || "No se pudo actualizar el avance.");
                    return;
                }

                await cargarDocentes();
            } catch (err) {
                alert("Error de conexión al actualizar el avance.");
            }
        }

        function crearBoton(etiqueta, color, alHacerClic, deshabilitado = false) {
            const boton = document.createElement("button");
            boton.type = "button";
            boton.textContent = etiqueta;
            boton.style.width = "auto";
            boton.style.margin = "0";
            boton.style.padding = "6px 12px";
            boton.style.backgroundColor = color;
            boton.style.color = "#fff";
            boton.disabled = deshabilitado;
            boton.addEventListener("click", alHacerClic);
            return boton;
        }

        async function cargarDocentes() {
            try {
                const resp = await apiFetch("/api/docentes");
                const data = await resp.json();

                if (!resp.ok) {
                    throw new Error(data.mensaje || "Error al cargar docentes");
                }

                const docentes = data.docentes || [];
                docentesCargados = docentes;
                cuerpoTabla.innerHTML = "";

                if (docentes.length === 0) {
                    cuerpoTabla.innerHTML =
                        '<tr><td colspan="5">No hay docentes registrados en MongoDB todavía.</td></tr>';
                    if (contador) contador.textContent = "Mostrando 0 de 0";
                    if (sinResultados) sinResultados.hidden = true;
                    return;
                }

                docentes.forEach((docente) => {
                    const tr = document.createElement("tr");
                    tr.dataset.id = docente.id;

                    const tdNombre = document.createElement("td");
                    tdNombre.textContent = docente.nombre;

                    const tdCorreo = document.createElement("td");
                    tdCorreo.textContent = docente.email;

                    const tdCursos = document.createElement("td");
                    tdCursos.textContent = `${docente.cursosAprobados} / ${docente.totalCursos}`;

                    const tdProgreso = document.createElement("td");
                    tdProgreso.textContent = `${docente.progreso}%`;

                    const tdAcciones = document.createElement("td");
                    const grupo = document.createElement("div");
                    grupo.style.display = "flex";
                    grupo.style.flexWrap = "wrap";
                    grupo.style.gap = "6px";

                    grupo.appendChild(
                        crearBoton("− Curso", "#4b5563", () =>
                            actualizarCursos(docente.id, docente.cursosAprobados - 1),
                            docente.cursosAprobados <= 0
                        )
                    );
                    grupo.appendChild(
                        crearBoton("+ Curso", "#15803d", () =>
                            actualizarCursos(docente.id, docente.cursosAprobados + 1),
                            docente.cursosAprobados >= docente.totalCursos
                        )
                    );
                    grupo.appendChild(
                        crearBoton("Eliminar", "#b91c1c", () => eliminarDocente(docente.id, docente.nombre))
                    );

                    tdAcciones.appendChild(grupo);
                    tr.append(tdNombre, tdCorreo, tdCursos, tdProgreso, tdAcciones);
                    cuerpoTabla.appendChild(tr);
                });

                filtrarDocentes();
            } catch (err) {
                cuerpoTabla.innerHTML =
                    '<tr><td colspan="5">Error al cargar los datos desde MongoDB.</td></tr>';
                if (contador) contador.textContent = "Mostrando 0 de 0";
            }
        }

        if (btnExportar) {
            btnExportar.addEventListener("click", () => exportarReporteGlobal(docentesCargados));
        }

        buscador.addEventListener("input", filtrarDocentes);
        cargarDocentes();
    }

    // --- 5. Panel del docente: avance y cursos desde MongoDB ---
    const cuerpoCursos = document.getElementById("cuerpoCursosDocente");
    if (cuerpoCursos) {
        const resumen = document.getElementById("resumenDocente");

        (async () => {
            try {
                const resp = await apiFetch("/api/perfil");
                const data = await resp.json();

                if (resp.status === 404) {
                    cerrarSesion();
                    return;
                }
                if (!resp.ok) {
                    throw new Error(data.mensaje || "Error al cargar el perfil");
                }

                const perfil = data.usuario;
                localStorage.setItem("usuario", JSON.stringify(perfil));

                if (resumen) {
                    resumen.textContent =
                        `Bienvenido/a, ${perfil.nombre}. Avance general: ${perfil.progreso}% ` +
                        `(${perfil.cursosAprobados} de ${perfil.totalCursos} cursos aprobados).`;
                }
                renderizarCursosDocente(perfil, cuerpoCursos);
            } catch (err) {
                cuerpoCursos.innerHTML =
                    '<tr><td colspan="3">No se pudieron cargar tus capacitaciones.</td></tr>';
            }
        })();
    }
});

function renderizarCursosDocente(perfil, cuerpo) {
    cuerpo.innerHTML = "";

    CATALOGO_CURSOS.slice(0, perfil.totalCursos).forEach((curso, indice) => {
        const aprobado = indice < perfil.cursosAprobados;
        const enProgreso = indice === perfil.cursosAprobados;

        const tr = document.createElement("tr");

        const tdCurso = document.createElement("td");
        tdCurso.textContent = curso;

        const tdEstado = document.createElement("td");
        const estado = document.createElement("span");
        estado.style.fontWeight = "bold";
        if (aprobado) {
            estado.textContent = "Completado";
            estado.style.color = "green";
        } else if (enProgreso) {
            estado.textContent = "En Progreso";
            estado.style.color = "orange";
        } else {
            estado.textContent = "Pendiente";
            estado.style.color = "#6b7280";
        }
        tdEstado.appendChild(estado);

        const tdConstancia = document.createElement("td");
        const boton = document.createElement("button");
        boton.type = "button";
        if (aprobado) {
            boton.textContent = "Descargar PDF";
            boton.addEventListener("click", () => descargarConstanciaDinamica(curso));
        } else {
            boton.textContent = "No disponible";
            boton.disabled = true;
        }
        tdConstancia.appendChild(boton);

        tr.append(tdCurso, tdEstado, tdConstancia);
        cuerpo.appendChild(tr);
    });
}

// --- 6. Descarga de constancia en PDF ---
function descargarConstanciaDinamica(nombreCurso) {
    if (!window.jspdf) {
        alert("La librería de PDF aún se está cargando. Espera un segundo e inténtalo de nuevo.");
        return;
    }

    const datosUsuario = leerUsuario();
    const emailUsuario = datosUsuario && datosUsuario.email ? datosUsuario.email : "invitado@certus.edu.pe";
    const nombreLimpio =
        datosUsuario && datosUsuario.nombre
            ? datosUsuario.nombre.toUpperCase()
            : emailUsuario.split("@")[0].replace(/\./g, " ").toUpperCase();

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    doc.setFont("helvetica", "bold");
    doc.setFontSize(22);
    doc.setTextColor(0, 64, 128);
    doc.text("CERTIFICADO DE CAPACITACIÓN", 105, 40, null, null, "center");

    doc.setFont("helvetica", "normal");
    doc.setFontSize(14);
    doc.setTextColor(50, 50, 50);
    doc.text("Se otorga la presente constancia a:", 105, 60, null, null, "center");

    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(nombreLimpio, 105, 75, null, null, "center");

    doc.setFontSize(11);
    doc.setFont("helvetica", "italic");
    doc.setTextColor(100, 100, 100);
    doc.text(`Correo institucional: ${emailUsuario}`, 105, 85, null, null, "center");

    doc.setFontSize(14);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(50, 50, 50);
    doc.text("Por haber completado satisfactoriamente el curso:", 105, 105, null, null, "center");

    doc.setFontSize(16);
    doc.setFont("helvetica", "bold");
    doc.text(`"${nombreCurso}"`, 105, 120, null, null, "center");

    doc.setFontSize(10);
    doc.setFont("helvetica", "italic");
    doc.text("Emitido por la Escuela de Educación Superior CERTUS", 105, 150, null, null, "center");

    doc.save(`Constancia_${nombreLimpio.replace(/\s+/g, "_")}.pdf`);
}

// --- 7. Exportar el reporte global de docentes a Excel ---
// Evita que Excel interprete un texto como fórmula (=, +, -, @)
function limpiarCeldaExcel(valor) {
    const texto = String(valor ?? "");
    return /^[=+\-@]/.test(texto) ? `'${texto}` : texto;
}

function exportarReporteGlobal(docentes) {
    if (!window.XLSX) {
        alert("La librería de Excel aún se está cargando. Espera un segundo e inténtalo de nuevo.");
        return;
    }
    if (!docentes || docentes.length === 0) {
        alert("No hay docentes registrados para exportar.");
        return;
    }

    const filas = docentes.map((d) => ({
        "Docente": limpiarCeldaExcel(d.nombre),
        "Correo institucional": limpiarCeldaExcel(d.email),
        "Cursos aprobados": `${d.cursosAprobados} / ${d.totalCursos}`,
        "Progreso general (%)": d.progreso
    }));

    const hoja = XLSX.utils.json_to_sheet(filas);
    hoja["!cols"] = [{ wch: 30 }, { wch: 34 }, { wch: 18 }, { wch: 20 }];

    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, "Reporte");

    const fecha = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(libro, `Reporte_Capacitaciones_${fecha}.xlsx`);
}