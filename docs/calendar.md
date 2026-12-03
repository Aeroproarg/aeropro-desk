# Calendario y Google Calendar

## Qué hace
- `/calendario`: grilla mensual con producciones (azul) y reuniones/eventos (amarillo). En el celular, lista del mes.
- Reuniones: crear, editar y borrar desde `/calendario/eventos/...` (Coordinación, Administración, Producción, Responsable de proyecto y Edición; Freelance solo ve).
- Cada cambio en producciones, reuniones o participantes deja un pedido en `calendar_sync_queue` (migración `20261028_calendar.sql`).
- `POST /api/calendar/sync` copia esos cambios al Google Calendar compartido "AeroPro Desk" (cuenta aeroproargentina@gmail.com) con una cuenta de servicio.
  - Lo llama un Database Webhook de Supabase en cada pedido nuevo (header `x-calendar-sync-secret`) y también el botón "Sincronizar ahora".
  - Código de evento fijo (`aprod…` / `aevt…`): nunca duplica. Si alguien lo borra en Google, la próxima sincronización lo vuelve a crear.
  - Producción cancelada / no realizada / sin fecha y reunión cancelada o borrada: se quita de Google.

## Variables en Netlify (nunca en el código)
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_KEY` (la `private_key` del JSON), `GOOGLE_CALENDAR_ID`, `CALENDAR_SYNC_SECRET`.

## Vuelta: Google → plataforma (migración 20261203_calendar_two_way.sql)
- Google avisa cada cambio a `POST /api/calendar/google-webhook` (canal "watch" de 7 días, token = CALENDAR_SYNC_SECRET).
- `POST /api/calendar/pull` (header x-calendar-sync-secret) lee los cambios con syncToken y renueva el canal. Lo llama pg_cron cada hora (job "aeropro-calendario-google").
- Reglas: gana el último cambio (se compara la hora del cambio en Google con el último pedido de la plataforma en calendar_sync_queue);
  producción borrada en Google se vuelve a crear; reunión borrada en Google se borra; evento nuevo hecho en Google entra como reunión
  (si empieza desde ayer en adelante; los recurrentes no se importan). De Google se toman título, fecha/hora y lugar.
- Lo que llega de Google no se vuelve a mandar (marca aeropro.from_google) y figura en Actividad como "Google Calendar".
- Estado en la tabla calendar_google_state (sync_token, canal, última lectura, último error).
