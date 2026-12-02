# Takeat Tablet (app Android)

App Android do tablet de mesa: o front [`tablet`](https://github.com/TakeatGD/tablet)
(deploy Amplify da `main`) em tela cheia num WebView, com o mesmo esquema do
totem:

- **update remoto do APK** — consulta o backend às 04:00 e no boot que perdeu
  a janela, baixa, confere sha256 e certificado e instala sem confirmação;
  publicação, regressão e download pelo painel interno (Devs › Atualizações
  do tablet);
- **watchdog** — traz a tela de volta quando ela sai de foco e reinicia o
  processo quando a interface trava, sem restart-loop;
- **kiosk** — lock task com Device Owner; sem ele, kiosk simulado (watchdog +
  "Sobrepor a outros apps" + capa);
- **boot** — abre sozinho no `BOOT_COMPLETED` e no `MY_PACKAGE_REPLACED`.

Pacote `com.takeat.tablet` (substitui o antigo `com.tablettakeat`, release
1.0.0, que convive até o suporte desinstalar).

A base é a do [`totem-android`](https://github.com/TakeatGD/totem-app-android)
(React Native 0.71 + módulos Java), sem TEF, impressora e o que é do
autoatendimento.

## Docs

- [`docs/provisionamento.md`](docs/provisionamento.md) — reinstalação da
  base, Device Owner, tela oculta, o que o app faz sozinho.
- [`docs/troubleshooting.md`](docs/troubleshooting.md) — por sintoma.
- [`docs/release.md`](docs/release.md) — keystore, corte e publicação.

## Desenvolvimento

Node 22, JDK 17, Android SDK com a plataforma 34.

```bash
npm ci
npm run typecheck && npm run lint && npm test
cd android && ./gradlew :app:testDevDebugUnitTest
```

O wrapper de staging (build web do repo `tablet` embarcado, backend de
staging) fica em [`staging/`](staging/build-staging.sh).
