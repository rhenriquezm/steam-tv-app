# Te paseo Stream

Reproductor IPTV ligero para LG webOS (probado como objetivo: webOS 6.5). Usa la API Xtream Codes.
Sin frameworks: listas virtualizadas, carga por categoría y `<video>` nativo.

## Desarrollo local
    npm run dev        # http://localhost:8080
Chrome de escritorio no reproduce `.m3u8` ni AC3; para probar vídeo usa Safari o la TV.

## Empaquetar e instalar en la TV
    npm i -g @webos-tools/cli
    npm run webos:pack
    ares-install -d tv dist/com.lite.iptvplayer_1.0.0_all.ipk
    ares-launch -d tv com.lite.iptvplayer
Requiere la app Developer Mode en la TV.
