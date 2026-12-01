#!/usr/bin/env bash
# Gera um APK "Tablet Takeat (staging)" com o build web do repo `tablet` embarcado,
# apontando para o backend de staging. Convive com o com.tablettakeat de produção
# (pacote com.tablettakeat.staging).
#
# Uso:
#   staging/build-staging.sh [ref]           # ref do repo tablet; padrão origin/staging
#
# Variáveis opcionais:
#   API_URL     backend (padrão https://testbackend.takeat.app)
#   GD_URL      cliente GD usado no QR de "pagar pelo celular" (padrão https://gd.takeat.app)
#   START_URL   se definida, o APK abre essa URL em vez dos assets embarcados
#               (ex.: um preview do Amplify ou http://IP-do-pc:4173)
#   TABLET_REPO caminho do repo tablet (padrão ../../tablet)
#
# Requisitos: Node 20+, yarn 1, JDK 17, Android SDK (platforms;android-33,
# build-tools;33.0.0) em ~/Android/Sdk ou ANDROID_HOME.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
TABLET_REPO=${TABLET_REPO:-$HERE/../../tablet}
REF=${1:-origin/staging}
API_URL=${API_URL:-https://testbackend.takeat.app}
GD_URL=${GD_URL:-https://gd.takeat.app}
START_URL=${START_URL:-}
WORK=$HERE/.web-build
WWW=$HERE/android/app/src/main/assets/www

if [ ! -d "$WORK/.git" ] && [ ! -f "$WORK/.git" ]; then
  git -C "$TABLET_REPO" fetch origin
  git -C "$TABLET_REPO" worktree add --detach "$WORK" "$REF"
else
  git -C "$TABLET_REPO" fetch origin
  git -C "$WORK" checkout --detach "$REF"
fi
SHA=$(git -C "$WORK" rev-parse --short HEAD)
echo "== tablet @ $REF ($SHA)"

if [ -z "$START_URL" ]; then
  echo "== build web (VITE_API_KEY=$API_URL)"
  (cd "$WORK" && yarn install --frozen-lockfile)
  (cd "$WORK" && VITE_API_KEY="$API_URL" VITE_GD_CLIENT_URL="$GD_URL" npx tsc \
     && VITE_API_KEY="$API_URL" VITE_GD_CLIENT_URL="$GD_URL" npx vite build --sourcemap false)
  rm -rf "$WWW"
  mkdir -p "$WWW"
  cp -R "$WORK/dist/." "$WWW/"
else
  echo "== START_URL=$START_URL (assets embarcados ignorados)"
  rm -rf "$WWW"; mkdir -p "$WWW"
fi

echo "== build APK"
[ -f "$HERE/android/local.properties" ] || echo "sdk.dir=${ANDROID_HOME:-$HOME/Android/Sdk}" > "$HERE/android/local.properties"
(cd "$HERE/android" && ./gradlew --no-daemon -q assembleDebug \
   -PversionName="staging-$SHA" -PstartUrl="$START_URL")

mkdir -p "$HERE/dist"
OUT="$HERE/dist/tablet-staging-$SHA.apk"
cp "$HERE/android/app/build/outputs/apk/debug/app-debug.apk" "$OUT"
echo "== APK: $OUT"
echo "   instalar: adb install -r \"$OUT\""
echo "   abrir:    adb shell am start -n com.tablettakeat.staging/.MainActivity"
