# Provisionamento do tablet — da caixa (ou do app antigo) à mesa

Este roteiro leva um tablet de mesa ao app **Takeat Tablet** (`com.takeat.tablet`):
o front `tablet` (deploy Amplify da `main`) num WebView, com **update remoto
do APK**, **watchdog** e **kiosk**. Ele substitui o app antigo
`com.tablettakeat` (React Native, release 1.0.0 do GitHub), que não tem nada
disso.

Sintomas e correções em campo: [`troubleshooting.md`](./troubleshooting.md).
Corte e publicação de versão: [`release.md`](./release.md).

## A frota

RUM do Datadog, 30 dias até 01/12/2026, ~2.000 sessões, quase 90% Samsung:

| Android | Fatia | Kiosk simulado | Atualiza sozinho (sem Device Owner) |
|---|---|---|---|
| 16 | 51% | sim | sim, com o app em targetSdk ≥ 34 |
| 14 | 35% | sim | sim |
| 13 e 15 | 8% | sim | sim |
| 12 | < 1% | sim | sim |
| 8.1 a 11 | 6% | sim | **não**: o Android pede confirmação; sem Device Owner a troca fica para o suporte |

Modelos mais comuns: Galaxy Tab A7 Lite (SM-T220/T225), Tab A9 (SM-X110/X115),
Tab A11 (SM-X133/X135), Tab A9+ (SM-X210/X216), Lenovo Tab M9/M11
(TB310FU/TB311FU) e Tab A 8" (SM-T290, Android 11).

## 1. Antes de começar

- O link do APK novo (release do repo `tablet-app` no GitHub, como o 1.0.0
  hoje) e a **senha da tela oculta** (com o time de produto; não está em
  nenhum repo).
- O login do tablet da loja (o mesmo de hoje: QR ou credencial do restaurante).
- Wi-Fi da loja funcionando no tablet.

## 2. Reinstalação da base instalada (uma vez por tablet)

O app novo **convive** com o antigo: dá para instalar primeiro e desinstalar
o antigo no fim, sem a mesa ficar sem app no meio do caminho.

1. **Desligar o Auto Blocker** (só Samsung, One UI 6 ou mais nova):
   Configurações → Segurança e privacidade → Auto Blocker → desligado. Com ele
   ligado o Android não instala nada fora da loja — nem o APK novo, nem as
   atualizações automáticas dele.
2. **Instalar o APK novo:** abrir o link no navegador do tablet, baixar e
   tocar no arquivo. Na primeira vez o Android pede para permitir "instalar
   apps desta fonte" para o navegador (ou o app de arquivos): permitir e
   voltar.
3. **Abrir o Takeat Tablet** e fazer o **login do tablet**. O login não migra
   do app antigo (cada app tem o seu armazenamento).
4. **Tela oculta** (§4): aba **Ações** → seção **Kiosk**:
   - linha **"Reabrir sozinho"**: se estiver `BLOQUEADO`, tocar em **"Permitir
     reabrir sozinho"** e ligar **"Sobrepor a outros apps"** para o Takeat
     Tablet;
   - seção **Atualização do app**: a linha **"Atualiza sozinho"** tem que
     dizer `sim`. Se disser que falta "instalar apps desta fonte", tocar em
     **"Permitir instalar desta fonte"**, ligar para o Takeat Tablet e voltar;
   - aviso **"O app antigo do tablet ainda está instalado"**: tocar em
     **"Desinstalar o app antigo"** e confirmar no Android.
5. **Reiniciar o tablet** e conferir que o Takeat Tablet abre sozinho, já
   logado.
6. Prova do kiosk simulado: apertar HOME. Em até ~2 s o app volta.

## 3. Device Owner (kiosk real) — só em aparelho zerado

Com o app como **Device Owner (DO)**, ele entra em **lock task** sozinho:
HOME, recentes, barra de notificações e atalhos rápidos param de responder, e
o update é sempre silencioso (inclusive no Android 8 a 11).

O DO só se ativa por **adb**, num aparelho **sem nenhuma conta** (Google,
Samsung) — na prática, logo depois de um reset de fábrica, antes de entrar em
qualquer conta. Na base instalada isso normalmente não é viável: o kiosk
simulado (§2) é o caminho padrão.

Com o APK já instalado:

```bash
adb shell dpm set-device-owner com.takeat.tablet/com.takeat.TotemAdminReceiver
```

O nome da classe vai **completo**, como acima (o pacote do app e o pacote
Java da classe são diferentes). Conferir:

```bash
adb shell dumpsys device_policy | grep -i "device owner"
```

| Erro | Causa | Saída |
|---|---|---|
| `Unknown admin` | classe abreviada, ou o APK não está instalado | nome completo; instalar antes |
| `...already some accounts on the device` | tem conta no aparelho | remover a conta ou reset de fábrica |
| menção a admin/device owner existente | outro admin ativo | desativar o admin ou reset de fábrica |

**Desprovisionar:** só pelo próprio app (tela oculta → Ações → **Desinstalar
App**), que remove o DO e abre o desinstalador. Por adb o Android recusa.

## 4. Tela oculta

1. **7 toques na faixa do topo da tela, ao centro, dentro de 5 segundos.**
2. Digitar a **senha da tela oculta**.

Senha errada não revela nada; depois de alguns erros seguidos a tela impõe
uma espera crescente (com teto). A senha do tablet é diferente da do totem.

| Aba | O que tem |
|---|---|
| Operação | URL do front (Produção / Local / Custom), backend do update (vazio = produção), info do aparelho |
| Ações | modo quiosque (real / simulado / desativado), Kiosk e Watchdog, "Reabrir sozinho", app antigo, Desinstalar App, Atualização do app, Restaurar padrões |
| Testes | Reload WebView, Ver logs, Logs completos |

**Kiosk e Watchdog valem na hora** e **não voltam sozinhos**: desligado fica
desligado até alguém religar, inclusive depois de reiniciar.

- Para trocar o Wi-Fi ou mexer nas Configurações do Android: desligar o
  **Kiosk** e o **Watchdog**, fazer a manutenção, **religar os dois**.
- O **watchdog nasce ligado** no tablet: é ele que faz o kiosk simulado
  trazer o app de volta.

## 5. O que o app faz sozinho

| Situação | Comportamento |
|---|---|
| Boot do aparelho | abre sozinho (Device Owner ou "Sobrepor a outros apps") |
| Cliente aperta HOME / recentes / abre outro app | volta em ~1–2 s, com uma capa por cima da tela do Android durante a volta (kiosk simulado) |
| Diálogo do sistema por cima (permissão, teclado) | não força a volta |
| Interface travada (main thread ou JS) | reinicia o processo, com teto de 2 reinícios em 30 min |
| 04:00 às 06:00 | procura versão nova, mesmo com a tela apagada; se houver, instala sem perguntar e volta sozinho |
| 04:00 | recarrega o front |
| Ligado depois de ficar desligado de madrugada | faz a consulta das 04:00 que perdeu, logo depois do login carregar |
| Tela | sempre ligada enquanto o app está na frente |

## 6. Limites conhecidos (para CS e suporte)

- **Kiosk simulado** (sem Device Owner): a barra de notificações, os atalhos
  rápidos e o menu do botão de ligar continuam acessíveis. Só o Device Owner
  fecha isso.
- **Force-stop** pelas Configurações do Android mata o app até o próximo boot
  (é regra do Android). Com o kiosk ligado o cliente não chega lá.
- **Android 8 a 11 sem Device Owner:** a atualização automática não instala
  (o Android exige confirmação) nem baixa o APK. Um evento
  `app_update_failed` com código `USER_ACTION_REQUIRED` aparece no log por
  versão publicada; o suporte instala pela tela oculta
  → Atualização do app, com o watchdog desligado.
- **"instalar desta fonte" desligado:** a atualização automática para com
  `UNKNOWN_SOURCES_REQUIRED`, sem baixar.
- **Auto Blocker religado** (Samsung): a atualização automática baixa e o
  Android recusa na instalação (`STATUS_FAILURE_ABORTED`, "Self update is
  blocked by unknown source package"). O app tenta a mesma versão de novo só
  depois de 7 dias; desligar o Auto Blocker e instalar pela tela oculta →
  Atualização do app.
