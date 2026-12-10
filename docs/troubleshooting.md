# Troubleshooting do tablet — por sintoma

> Para suporte e técnico de campo — não precisa conhecer o código. Cada
> seção: o que aparece → causa provável → como diagnosticar → como recuperar
> → quando escalar.
>
> Instalação e reinstalação: [`provisionamento.md`](./provisionamento.md).

## Ferramentas de diagnóstico

1. **Tela oculta**: 7 toques no topo da tela, ao centro, em 5 s + senha.
   - Aba **Ações** → linha **"Modo quiosque"**: `real (Device Owner)`,
     `simulado (watchdog + Sobrepor)` ou `desativado`.
   - Aba **Ações** → **"Reabrir sozinho"**: `liberado (…)` ou `BLOQUEADO`.
   - Aba **Ações** → **Atualização do app**: versão instalada e linha
     **"Atualiza sozinho"** (`sim (…)` ou `não: <motivo>`).
   - Aba **Testes** → **"Ver logs"** e **"Logs completos"**: log local do
     dia, mais recente primeiro (retenção de 5 dias).
2. **Datadog**: eventos do app no log do backend (`@evento`,
   `@restaurant_id`, `integrationName:tablet`) — `app_update_failed`,
   `app_update_installed`, `watchdog_restart`, `webview_renderer_gone`,
   `crash_report`. A versão do app de cada tablet aparece no RUM
   (`service:tablet`) pelo user agent `TakeatTablet/<versão>`.
3. **adb** (cabo USB, "Depuração USB" ligada): `adb logcat`, `adb shell
   dumpsys device_policy`, `adb shell pm list packages | grep takeat`.

## O que se recupera sozinho — e o que não

| Situação | Recupera sozinho? |
|---|---|
| Cliente apertou HOME / recentes / abriu outro app | ✅ volta em ~1–2 s, se "Reabrir sozinho" estiver liberado e o watchdog ligado |
| Internet caiu e voltou | ✅ overlay "Sem conexão" + re-tentativas |
| Crash do app (Java/JS) | ✅ relança em segundos (watchdog ligado) |
| Interface congelada (main thread ou JS) | ✅ o watchdog reinicia o processo, no máximo 2 vezes em 30 min |
| Versão nova publicada | ✅ instala entre 04:00 e 06:00, mesmo com a tela apagada (ou no boot seguinte, se o tablet passou a madrugada desligado) |
| Reboot do aparelho | ✅ abre sozinho, se "Reabrir sozinho" estiver liberado |
| **Force-stop** pelas Configurações | ❌ até o próximo boot |
| **Tela apagada** pelo botão físico | ❌ ligar no botão |

---

## O app não volta quando o cliente sai dele

**O que aparece:** o cliente apertou HOME e ficou na tela inicial do Android.

**Causa provável:** "Reabrir sozinho" `BLOQUEADO` (falta "Sobrepor a outros
apps"); watchdog desligado; ou kiosk desligado na tela oculta.

**Diagnosticar:** tela oculta → Ações: "Modo quiosque" e "Reabrir sozinho".

**Recuperar:** abrir o Takeat Tablet; na tela oculta, religar **Kiosk** e
**Watchdog** e, se "Reabrir sozinho" estiver `BLOQUEADO`, tocar em
**"Permitir reabrir sozinho"** e ligar a permissão.

**Escalar:** tudo liberado e ligado e o app não volta → coletar "Logs
completos" e o modelo/Android do aparelho.

---

## O app não abriu depois de reiniciar o tablet

**Causa provável:** "Sobrepor a outros apps" não concedido (sem Device
Owner); ou o app foi desinstalado.

**Diagnosticar:**
```bash
adb shell pm list packages | grep takeat     # com.takeat.tablet tem que aparecer
adb shell appops get com.takeat.tablet SYSTEM_ALERT_WINDOW
```

**Recuperar:** abrir o app na mão e conceder a permissão pela tela oculta
(ver seção anterior).

---

## Tela "Sem conexão" ou tela branca

**Causa provável:** internet da loja caiu; ou o front engasgou.

**Diagnosticar:** outro aparelho na mesma rede navega? Tela oculta →
Operação → Info: `URL ativa` tem que ser
`https://main.dhs1151rg8mt8.amplifyapp.com` (preset **Produção**).

**Recuperar:** o app re-tenta sozinho. Para forçar: tela oculta → Testes →
**"Reload WebView"**. Persistindo: reiniciar o tablet.

---

## A atualização não chegou

**O que aparece:** o tablet segue numa versão antiga (tela oculta → Ações →
Atualização do app; ou o user agent no RUM).

**Causa provável, pelo código do `app_update_failed`:**

| Código | Causa | Saída |
|---|---|---|
| `NO_TOKEN` | tablet sem login | fazer o login do tablet |
| `HTTP_403` | loja sem o plano Tablet (`use_tablet`) | conferir o cadastro da loja |
| `UNKNOWN_SOURCES_REQUIRED` | "instalar desta fonte" desligado para o app | ligar a permissão pela tela oculta → Atualização do app |
| `STATUS_FAILURE_ABORTED` com "Self update is blocked by unknown source package" | Auto Blocker ligado (Samsung): o APK baixa e o Android recusa na instalação | desligar o Auto Blocker e instalar pela tela oculta → Atualização do app (sozinho, o app só tenta essa versão de novo depois de 7 dias) |
| `USER_ACTION_REQUIRED` | o Android exigiu confirmação: aparelho com Android 11 ou anterior sem Device Owner, ou permissão faltando | instalar pela tela oculta → Atualização do app (desligue o watchdog antes, senão o app cobre a confirmação; religue depois) |
| `SIGNATURE_MISMATCH` | APK publicado com outro certificado | escalar: a release está errada |
| `NETWORK` / `HTTP_5xx` | rede ou backend | tenta de novo a cada hora até as 06:00; sem resposta, na madrugada seguinte (o boot não instala no meio do dia) |

`USER_ACTION_REQUIRED` e `UNKNOWN_SOURCES_REQUIRED` saem **uma vez por
versão** e sem download: o log não repete toda madrugada. A recusa do Auto
Blocker só aparece depois do download: sai uma vez e a mesma versão só é
baixada de novo depois de 7 dias.
No Datadog, `terminalId` (`android-…`) separa os tablets da mesma loja.

O tablet consulta entre 04:00 e 06:00 e no boot que perdeu a janela. Para não esperar:
tela oculta → Ações → Atualização do app → **"Verificar atualizações"** e
**"Baixar e instalar"**.

---

## Tem dois apps Takeat no tablet

**Causa:** o app antigo (`com.tablettakeat`) não foi desinstalado na troca.

**Recuperar:** tela oculta → Ações → **"Desinstalar o app antigo"** e
confirmar no Android. O Takeat Tablet volta sozinho em até 2 minutos.

---

## Preciso mexer nas Configurações do Android (Wi-Fi, por exemplo)

Tela oculta → Ações: desligar **Kiosk** e **Watchdog** (os dois avisam o que
acontece e **não voltam sozinhos**). Fazer a manutenção, voltar ao Takeat
Tablet e **religar os dois**. Conferir a linha "Modo quiosque".
