# Alme TV Stream

Reproductor IPTV ligero para LG webOS (probado como objetivo: webOS 6.5). Usa la API Xtream Codes.
Sin frameworks: listas virtualizadas, carga por categoría y `<video>` nativo.

## Desarrollo local
    npm run dev        # http://localhost:8080

- Si no ves un cambio, es la caché de Chrome (el servidor de desarrollo no manda cabeceras anti-caché):
  recarga con **Cmd+Shift+R** o marca *Disable cache* en DevTools (Network). La versión se muestra
  abajo a la derecha (`v1.0.x`) y sirve para comprobarlo.
- Chrome de escritorio no reproduce `.m3u8`, AC3 ni **MPEG-TS**. Muchos servidores sirven URLs `.mp4`
  que en realidad son `video/mp2t`: en Chrome fallan con *código 4* y en la TV se ven bien. Para probar
  vídeo usa Safari o la TV.

## Conectar la TV (una sola vez)
Requisitos: el Mac y la TV en la **misma red** y `ares-cli` instalado.

    nvm use 24                          # este proyecto se usa con Node 24
    npm i -g @webos-tools/cli

1. En la TV instala **Developer Mode** (LG Content Store), ábrela, activa *Dev Mode Status* y *Key Server*.
   Anota la **IP** de la TV y la **Passphrase** que muestra la app.
2. Registra la TV en el Mac (el nombre `lg_tv` es el que usamos; `--default` la deja por defecto):

       ares-setup-device --add lg_tv --info "{'host':'IP_DE_LA_TV','port':'9922','username':'prisoner'}" --default

3. Descarga la clave SSH usando la passphrase de la app Developer Mode:

       ares-novacom --device lg_tv --getkey

4. Comprueba la conexión:

       ares-device-info -d lg_tv
       ares-setup-device --list        # muestra los dispositivos registrados

### Si la conexión falla
- **`EHOSTUNREACH` / `ETIMEDOUT` en `IP:9922`**: la TV está apagada o en suspensión, cambió de IP, o el
  Developer Mode caducó. Enciéndela, abre la app *Developer Mode* y comprueba que la sesión siga activa.
- **La IP cambió** (DHCP): actualízala sin volver a registrar nada:

      ares-setup-device --modify lg_tv -i "host=NUEVA_IP"

  Conviene reservar una IP fija para la TV en el router.
- **Developer Mode caduca** pasado un tiempo sin renovar: abre la app y extiende la sesión
  (botón de ampliar tiempo) o vuelve a activarla antes de instalar.
- **Passphrase o clave inválida**: repite el paso 3 con la passphrase actual (cambia al reactivar el modo).

## Empaquetar e instalar en la TV
Desde la raíz del proyecto, un solo comando (empaqueta, cierra la app, instala, verifica la versión y abre):

    source ~/.nvm/nvm.sh && nvm use 24 && cd ~/Desktop/Desarrollos/stream-app \
      && npm run webos:pack \
      && ares-launch --close com.lite.iptvplayer ; \
    ares-install dist/com.lite.iptvplayer_X.Y.Z_all.ipk \
      && ares-install --listfull | grep -E "^(id|version|title) :" \
      && ares-launch com.lite.iptvplayer

Cambia `X.Y.Z` por la versión de `app/appinfo.json`. Sin `-d` usa el dispositivo por defecto (`lg_tv`).

Pasos sueltos:

    npm run webos:pack                                         # genera dist/com.lite.iptvplayer_X.Y.Z_all.ipk
    ares-install dist/com.lite.iptvplayer_X.Y.Z_all.ipk        # instala
    ares-launch com.lite.iptvplayer                            # abre
    ares-launch --close com.lite.iptvplayer                    # cierra
    ares-inspect com.lite.iptvplayer --open                    # depurar con el inspector de Chrome
    ares-install --listfull | grep -E "^(id|version|title) :"  # ver qué versión hay instalada

### Buenas prácticas aprendidas
- **Sube la versión en cada cambio** (`version` en `app/appinfo.json` y el texto `v1.0.x` de `app/app.js`).
  Con el mismo número la TV puede quedarse con la app vieja y parecerá que "no se aplicaron los cambios".
- **Empaqueta siempre antes de instalar**: `ares-install` instala el `.ipk` que haya en `dist/`, aunque sea
  antiguo. `npm run webos:pack` empaqueta toda la carpeta `app/`.
- Tras instalar, `ares-install --listfull` debe mostrar la versión nueva; si sigue la anterior, la
  instalación falló.
- Para renovar iconos o splash: `app/icon.png` (80×80), `app/largeIcon.png` (130×130) y `app/bg.png` (1920×1080).
- `dist/` y `node_modules/` no se suben al repositorio (`.gitignore`).

## Subtítulos
La app **no descarga subtítulos externos**: solo usa los que vengan dentro del propio archivo de vídeo.

- Al reproducir una película o episodio, si el navegador de la TV expone pistas de texto
  (`video.textTracks`, de tipo `subtitles` o `captions`), aparece el botón **CC** en la barra de control.
  Cada pulsación pasa a la siguiente pista y, tras la última, los desactiva; un aviso arriba muestra el nombre.
- Si el archivo no trae pistas (o la TV no las expone), el botón **no aparece**. En directo no hay subtítulos.
- La pista de **audio** se cambia aparte con el botón de la nota musical.

### Qué se comprobó
- La API Xtream de este proveedor (`get_vod_info`) devuelve solo `audio`, `video`, `bitrate` y `duration`:
  **no incluye un campo `subtitles` ni URLs de subtítulos**, así que no hay nada que descargar de ahí.
- Los archivos se sirven como MPEG-TS (`video/mp2t`) aunque la URL termine en `.mp4`. En TS los subtítulos
  suelen ser DVB/teletexto (imagen) y el reproductor web no los expone: aunque existan, puede que no salgan.
- No se verificó en la TV si una película concreta trae pistas; depende del archivo.

### Si se quisieran subtítulos externos (no implementado)
1. Obtener un `.srt`/`.vtt` de un servicio (p. ej. OpenSubtitles, requiere cuenta y clave de API) o de un
   proveedor que los publique.
2. Convertir SRT a WebVTT en el cliente y añadirlo con un `<track kind="subtitles" src="blob:…">`
   o con `video.addTextTrack()`. Con eso el botón **CC** actual ya los listaría.
3. Ajustar el desfase con teclas, porque los subtítulos externos rara vez coinciden con la versión del vídeo.
