# Amigo Secreto (PWA anónima por WhatsApp)

Aplicación web instalable en celular (**PWA**) para organizar sorteos de Amigo Secreto con envío automático por **WhatsApp Cloud API de Meta**, sin guardar datos ni historial.

## Privacidad y anonimato
- **Sin base de datos ni historial**: el sorteo se ejecuta únicamente en memoria dentro de una Netlify Function (`netlify/functions/api.mjs`) y se descarta al instante.
- **Sin almacenamiento en el celular**: no utiliza `localStorage`, `sessionStorage`, `IndexedDB` ni cookies.
- **Secreto garantizado**: las asignaciones nunca se devuelven al navegador del organizador; solo se muestra si Meta aceptó cada aviso.

## Variables de entorno en Netlify

Configúralas en **Netlify → Site configuration → Environment variables** (marca `WHATSAPP_TOKEN` y `APP_PIN` como *Contains secret values* y habilita el alcance **Functions**):

| Variable | Requerida | Descripción |
|---|---|---|
| `WHATSAPP_TOKEN` | Sí | Token de acceso de Meta WhatsApp Cloud API. |
| `WHATSAPP_PHONE_NUMBER_ID` | Sí | Phone Number ID del remitente en Meta. |
| `WHATSAPP_MODE` | No | `text` (por defecto, ideal para el número de prueba de Meta) o `template`. |
| `WHATSAPP_TEMPLATE_NAME` | Solo si `template` | Nombre de la plantilla aprobada con 2 variables en orden: receptor y amigo secreto. |
| `WHATSAPP_TEMPLATE_LANGUAGE` | No | Código de idioma de la plantilla (por defecto `es`). |
| `APP_PIN` | No | PIN opcional para evitar que terceros usen tu cuota de WhatsApp. |

> **Nota para el número de prueba de Meta (`WHATSAPP_MODE=text`)**:
> 1. Agrega los números de los participantes como destinatarios autorizados en el panel de Meta for Developers.
> 2. Pide a cada participante que envíe un mensaje previo (por ejemplo, *"hola"*) al número de prueba de Meta dentro de las últimas 24 horas para abrir la ventana de conversación.

## Cómo subir a GitHub y desplegar en Netlify

1. Crea un repositorio nuevo en GitHub (por ejemplo, `amigo-secreto`).
2. En tu computador, abre una terminal en esta carpeta y ejecuta:
   ```powershell
   git remote add origin https://github.com/<tu-usuario>/amigo-secreto.git
   git branch -M main
   git add .
   git commit -m "Convierte Amigo Secreto en PWA anónima con Netlify Functions"
   git push -u origin main
   ```
3. Entra a [Netlify](https://app.netlify.com/) → **Add new site → Import an existing project → GitHub** y selecciona el repositorio.
4. Netlify detectará automáticamente `netlify.toml` (`publish = "dist"`, `command = "node scripts/generate-icons.mjs"` y `netlify/functions`).
5. Agrega las variables de entorno de la tabla anterior y haz **Trigger deploy**.

## Cómo instalar la PWA en tu celular

- **Android (Chrome)**: abre la URL de Netlify y toca el botón **Instalar app** (o menú `⋮` → *Instalar aplicación*).
- **iPhone (Safari)**: abre la URL de Netlify → toca **Compartir** → **Agregar a inicio**.
