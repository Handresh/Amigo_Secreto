# Amigo Secreto

La [app privada](https://amigo-secreto-sorteo-abe6.handresh.chatgpt.site/) permite sortear y enviar avisos por WhatsApp. GitHub Pages sirve la simulación estática.

En la app privada, abre **Configurar WhatsApp** e ingresa el **Phone Number ID** y un token de Meta. Usa **Enviarme mensaje de prueba** con un número autorizado en Meta. Para el sorteo de prueba con texto libre, cada destinatario debe haber escrito al número emisor en las últimas 24 horas. En producción, configura una plantilla aprobada por Meta con dos variables posicionales en el cuerpo: nombre del destinatario y nombre de la persona asignada.

## Compilación del servidor

Ejecuta `node build.mjs index.html` para generar `dist/server/index.js`. El Worker requiere el acceso autenticado de Sites, un binding D1 llamado `DB`, la migración en `drizzle/` y un secreto `SESSION_KEY` de 32 bytes en Base64 URL. Configura `APP_ORIGIN` con el origen de la app. La app guarda el token en una cookie cifrada de sesión. Meta confirma la aceptación del envío. La entrega se comprueba en el WhatsApp del destinatario.
