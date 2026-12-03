document.addEventListener("DOMContentLoaded", () => {
    const DOMINIO = "@certus.edu.pe";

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

    // --- 4. Panel del gestor: carga dinámica, eliminación y filtro ---
    const buscador = document.getElementById("buscarDocente");
    const tabla = document.getElementById("tablaDocentes");
    const cuerpoTabla = document.getElementById("cuerpoTablaDocentes");

    if (buscador && tabla && cuerpoTabla) {
        const contador = document.getElementById("contadorDocentes");
        const sinResultados = document.getElementById("sinResultados");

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
                const resp = await fetch(`/api/docentes/${encodeURIComponent(id)}`, {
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

        async function cargarDocentes() {
            try {
                const resp = await fetch("/api/docentes");
                const data = await resp.json();

                if (!resp.ok) {
                    throw new Error(data.mensaje || "Error al cargar docentes");
                }

                const docentes = data.docentes || [];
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
                    const btnEliminar = document.createElement("button");
                    btnEliminar.type = "button";
                    btnEliminar.textContent = "Eliminar";
                    btnEliminar.style.width = "auto";
                    btnEliminar.style.padding = "6px 12px";
                    btnEliminar.style.backgroundColor = "#b91c1c";
                    btnEliminar.style.color = "#fff";
                    btnEliminar.addEventListener("click", () =>
                        eliminarDocente(docente.id, docente.nombre)
                    );
                    tdAcciones.appendChild(btnEliminar);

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

        buscador.addEventListener("input", filtrarDocentes);
        cargarDocentes();
    }
});

// --- 5. Descarga de constancia en PDF ---
function descargarConstanciaDinamica(nombreCurso) {
    if (!window.jspdf) {
        alert("La librería de PDF aún se está cargando. Espera un segundo e inténtalo de nuevo.");
        return;
    }

    const datosUsuario = JSON.parse(localStorage.getItem("usuario"));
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

// --- 6. Exportar tabla a Excel ---
function exportarTablaAExcel(tableID, filename = "") {
    if (!window.XLSX) {
        alert("La librería de Excel aún se está cargando. Espera un segundo e inténtalo de nuevo.");
        return;
    }
    const table = document.getElementById(tableID);
    if (!table) {
        alert("No se encontró la tabla para exportar.");
        return;
    }
    const wb = XLSX.utils.table_to_book(table, { sheet: "Reporte" });
    XLSX.writeFile(wb, filename ? filename + ".xlsx" : "Reporte_Capacitaciones.xlsx");
}