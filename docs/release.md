# Release do Takeat Tablet

O app usa a mesma base do `totem-android` (React Native 0.71 + módulos Java)
e o mesmo esquema de release. **Não há CI**: a release é local, e a
publicação vai para **Devs › Atualizações do tablet** no painel interno
(`POST /admin/tablet/releases` do api-garcom-digital).

## Variantes

| Variante | applicationId | URL default | Assinatura | Uso |
|---|---|---|---|---|
| `devDebug` | `com.takeat.tablet.dev` | `http://localhost:5173` (Vite do repo `tablet`, por `adb reverse`) | debug.keystore | dia a dia (Metro) |
| `devRelease` | `com.takeat.tablet.dev` | idem | release se houver, senão debug | teste de release |
| `prodDebug` | `com.takeat.tablet` | produção | debug.keystore | debug apontando produção |
| `prodRelease` | `com.takeat.tablet` | `https://main.dhs1151rg8mt8.amplifyapp.com` | **release** | **artefato da frota** |

O `.dev` permite instalar dev e prod lado a lado. Override da URL em
qualquer build: `-PtotemUrl=...` ou env `TOTEM_URL`; em runtime, tela oculta
→ Operação → URL do front.

## Keystore do tablet

O tablet tem **keystore próprio**, diferente do totem e do app antigo
(`com.tablettakeat`, cuja chave não é usada: cada tablet é reinstalado uma
vez). Gerar **uma vez só** — perder ou duplicar o keystore = frota que não
atualiza:

```bash
keytool -genkeypair -v -keystore android/app/tablet.keystore \
  -alias tablet -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Takeat Tablet, O=TAKEAT TECNOLOGIA LTDA, C=BR"
```

Copiar `android/keystore.properties.example` → `android/keystore.properties`
(git-ignored) com `storeFile=tablet.keystore`, `keyAlias=tablet` e as
senhas. Guardar keystore e senhas no cofre do time, com backup.

A fingerprint do certificado vira a env **`TABLET_KEYSTORE_SHA256`** do
backend (sem ela a publicação do tablet fica desligada) e é a mesma que o
script de release confere:

```bash
keytool -list -v -keystore android/app/tablet.keystore -alias tablet | grep SHA256
```

⚠️ Sem `keystore.properties`, o build de release assina **em silêncio** com
o `debug.keystore` (que está no repo). Em qualquer build que vá para um
tablet de campo, passar **`-PrequireReleaseKeystore`**: a ausência do
keystore vira erro de build.

## Cortar uma versão

```bash
cd android && ./gradlew assembleProdRelease --no-daemon \
  -PrequireReleaseKeystore -PversionName=2.0.0 -PversionCode=2000
# saída: app/build/outputs/apk/prod/release/app-prod-universal-release.apk
```

- `versionCode` final = `-PversionCode` × 1000 + ABI; o universal termina em
  **999** (2.0.0 → `2000999`). É sempre o universal que vai para a frota.
- `-PversionName` é obrigatório (sem ele sai `0.1.0` e o script recusa).
- Cada versão nova precisa de `-PversionCode` maior que o de todas as
  publicadas, inclusive as retiradas.
- Marcar o commit: `git tag v2.0.0 && git push origin v2.0.0`.

## Validar antes de publicar

A versão publicada vale **para todas as lojas com o plano Tablet** (não há
canário). Antes de publicar:

1. `adb install -r app-prod-universal-release.apk` num tablet de bancada
   (por cima da versão anterior, para provar que o update passa).
2. Fazer login, abrir o cardápio, mandar um pedido de teste.
3. HOME → o app volta; reiniciar → o app abre sozinho.

## Publicar

```bash
npm run release:publish -- --notes "o que muda"
```

O script (`tools/release/publish.js`, Node 22, sem dependências) recusa no
primeiro problema:

1. `aapt2 dump badging`: pacote `com.takeat.tablet` (o flavor dev é
   recusado), `versionCode` terminado em 999, `versionName` no formato
   `1.2.3[-rcN]`, ABIs `arm64-v8a` + `armeabi-v7a`.
2. `apksigner verify --print-certs -v`: um só signatário, nunca
   `CN=Android Debug`, SHA-256 do certificado igual ao do keystore do tablet
   (`TABLET_KEYSTORE_SHA256`, ou `keystore.properties` + `keytool`).
3. sha256 e tamanho, resumo e confirmação (`--yes` pula).
4. `POST /admin/tablet/releases` com JWT de funcionário dos setores tech ou
   devs (`TABLET_RELEASE_TOKEN`, ou `--email`/`TABLET_RELEASE_EMAIL` + senha
   e o código de 6 dígitos que chega por e-mail, digitados no terminal). Sem
   terminal interativo, só com `TABLET_RELEASE_TOKEN`.
5. Registro em `docs/releases-publicadas.md`.

Opções: `--apk <path>`, `--backend <url>` ou `TABLET_BACKEND_URL` (staging),
`--dry-run` (confere tudo, não publica — rodar antes de cada release).

## O que acontece nos tablets

- Toda loja com o plano Tablet recebe a versão **ativa** (a mais nova não
  retirada). **Regredir versão** no painel retira a ativa e a anterior volta
  a ser oferecida; quem já instalou a retirada fica nela (o Android não
  aceita versionCode menor) — para esses, cortar uma versão nova a partir do
  commit bom.
- O tablet consulta na **janela das 04:00 às 06:00** (alarme do sistema,
  que dispara mesmo com a tela apagada; sem resposta do backend, tenta de
  novo a cada hora dentro da janela e, se a janela fechar sem resposta, só
  na madrugada seguinte) e no **boot que perdeu a janela** (tablet desligado
  de madrugada, sem nenhuma tentativa), depois que o login do front
  carregou. Havendo versão nova: tela "Atualizando o app", download,
  conferência (sha256, pacote, versionCode e certificado igual ao instalado)
  e instalação **sem confirmação** (Device Owner, ou Android 12+ com
  "instalar desta fonte" e targetSdk adequado). O app volta sozinho na
  versão nova.
- Se o aparelho não instala sem confirmação (Android 11 ou anterior sem
  Device Owner, "instalar desta fonte" desligado), o app nem
  baixa: registra **um** `app_update_failed` por versão, com
  `USER_ACTION_REQUIRED` ou `UNKNOWN_SOURCES_REQUIRED`; a tela do sistema
  nunca é aberta sozinha. A instalação manual fica na tela oculta → Ações →
  Atualização do app.
- Auto Blocker ligado (Samsung) não aparece antes: o app baixa e o Android
  recusa na instalação (`STATUS_FAILURE_ABORTED`, "Self update is blocked by
  unknown source package"). Sai um `app_update_failed` e a mesma versão só é
  baixada de novo depois de 7 dias.
- Desfecho no log remoto (`/restaurants/tablet/android/log`):
  `app_update_failed` (com `etapa` e `code`) e `app_update_installed`.

## targetSdk

`targetSdk` 34: é o mínimo para o Android 16 instalar o self-update sem
confirmação. O **Android 17 vai exigir 35** — quando a frota chegar lá, subir
o `targetSdk` (o que pede AGP 8 e um React Native mais novo que o 0.71).
