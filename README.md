# Amigo Secreto (PWA 100% anónima por WhatsApp)

Aplicación web instalable en celular (**PWA**) para organizar sorteos de Amigo Secreto mediante **enlaces secretos cifrados** compartidos por WhatsApp, sin servidores, sin base de datos y sin historial.

## Cómo funciona
1. Agrega los participantes (nombre y número de WhatsApp) manualmente o desde tus contactos en Android.
2. Presiona **Sortear y crear enlaces secretos**: la app sortea aleatoriamente sin auto-asignaciones y cifra el resultado de cada persona con **AES-GCM** dentro del fragmento `#s=...` del enlace.
3. Toca **Enviar por WhatsApp** junto a cada participante: se abre WhatsApp con su mensaje y enlace secreto listo para enviar, **sin mostrarle al organizador quién le tocó a quién**.
4. Cada participante abre su enlace en su celular, confirma su nombre y descubre su Amigo Secreto.

## Privacidad y anonimato
- **Cero servidor y cero base de datos**: el fragmento `#s=...` nunca se envía a ningún servidor ni queda en logs.
- **Cero historial en el celular**: no utiliza `localStorage`, `sessionStorage`, `IndexedDB` ni cookies. Al cerrar o iniciar otro sorteo se borra todo de memoria.
- **Sin límites de Meta**: no requiere tokens, plantillas ni ventana de 24 horas; funciona con cualquier contacto de WhatsApp y también sin conexión para crear el sorteo.

## Despliegue en Netlify

El archivo `netlify.toml` publica `dist/` y ejecuta `node scripts/generate-icons.mjs` para generar automáticamente los íconos PNG de la PWA (`192x192`, `512x512`, `maskable` y `180x180` para iOS).

## Cómo instalar la PWA en tu celular

- **Android (Chrome)**: abre la URL de Netlify y toca **Instalar app** (o menú `⋮` → *Instalar aplicación*).
- **iPhone (Safari)**: abre la URL de Netlify → toca **Compartir** → **Agregar a inicio**.
