# BON SAMPLE STORE

Loja de samples gratuitos com cara de FL Studio. A pessoa escuta na página,
coloca o email e recebe o arquivo original do seu Google Drive na caixa de entrada.
A única contrapartida é dar os créditos.

Tudo roda de graça: **GitHub Pages** (site) + **Google Apps Script** (envio) +
**Google Drive** (arquivos).

---

## Como funciona

```
     NAVEGADOR                    GITHUB PAGES              GOOGLE
  ┌──────────────┐          ┌────────────────────┐    ┌──────────────┐
  │ Channel Rack │◄─ toca ──│ previews/*.mp3     │    │              │
  │ forma de onda│          │ (leve, ~500 KB)    │    │              │
  │              │          │                    │    │              │
  │              │◄─ lê ────│ data/samples.json  │    │              │
  │              │          │ (catálogo)         │    │              │
  └──────┬───────┘          └────────────────────┘    │              │
         │                            ▲                │              │
         │  email + id do sample      │ lê o catálogo  │              │
         │  (POST)                    │                │              │
         ▼                            │                │              │
  ┌────────────────────────────────────────────┐      │   DRIVE      │
  │        GOOGLE APPS SCRIPT                  │──────│   WAV 24-bit │
  │  confere o id, pega o arquivo, manda email │      │   (pesado)   │
  └────────────────────────────────────────────┘      └──────────────┘
                        │
                        ▼
                  📧 caixa de entrada
```

**Por que o preview fica no GitHub e não no Drive?**
Porque o Google Drive não serve áudio para páginas web — ele bloqueia por CORS
e responde com uma página HTML em vez do arquivo. Testei as três URLs conhecidas
(`drive.google.com/uc`, `drive.usercontent.google.com/download`, `docs.google.com/uc`)
e todas falham num `<audio>` e num `fetch`. Então:

- **preview em MP3** mora aqui no repositório → o site toca na hora, sem CORS;
- **arquivo original em WAV** mora só no seu Drive → vai por email.

De quebra, o visitante nunca baixa 9 MB só para ouvir 10 segundos.

---

## O que dá para fazer na página

- **Ouvir** clicando em qualquer ponto da forma de onda
- **Testar em outro tom**: na janela *Detalhes*, o teclado tem a tônica no centro
  (marcada com •). Clicar numa tecla toca o sample naquele tom e mostra o BPM e a
  duração que ele passa a ter. Isso muda a velocidade junto, igual ao sampler do FL —
  não é time-stretch. Ex.: o *Triunfo* em Dm/111 BPM vira Fm/132 BPM se você subir 3 semitons.
- **Filtrar** por categoria no browser da esquerda, ou buscar por nome, tom, BPM ou tag
- **Pedir por email**, aceitando o compromisso dos créditos

O play **não fica em loop** por padrão. Se quiser repetir, tem o botão ⟳ no topo.

**No computador**, as janelas são arrastáveis e **redimensionáveis** pela alcinha do canto
inferior direito. O tamanho e a posição ficam guardados no navegador, então a loja abre
do jeito que você deixou. Sem nada guardado, elas abrem em cascata — a lista atrás, os
detalhes deslocados na frente — em vez de esticadas de ponta a ponta.

**No celular**, as pastas viram uma gaveta no botão de traços (☰) e os detalhes do sample
abrem **por cima** da lista, em tela cheia, com botão de fechar.

---

## 1. Rodar na sua máquina

O site precisa de um servidor — abrir o `index.html` com duplo clique não funciona,
porque o navegador bloqueia a leitura do `samples.json` em `file://`.

```bash
python -m http.server 8080
```

Depois abra <http://localhost:8080>.

Sem a URL do Apps Script configurada, o formulário roda em **modo demo**: ele valida
tudo e mostra o que aconteceria, mas não envia email nenhum.

---

## 2. Publicar no GitHub Pages

```bash
git init
git add .
git commit -m "primeira versao da loja"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/bon-sample-store.git
git push -u origin main
```

No GitHub: **Settings → Pages → Source: Deploy from a branch → main / (root)**.

Em um ou dois minutos o site está em `https://SEU-USUARIO.github.io/bon-sample-store/`.

> O arquivo `.nojekyll` já está aqui — ele impede o GitHub de processar a pasta
> como um blog Jekyll, o que quebraria os caminhos.

---

## 3. Ligar o envio por email

> ⚠️ **Faça isto logado na conta que é dona dos samples no Drive.**
> O sample de teste pertence a `contatobonbap@gmail.com`. O Apps Script roda "como você",
> então ele precisa ser criado nessa mesma conta — senão não consegue mexer no
> compartilhamento dos arquivos, e os emails saem com o remetente errado.

### 3.1. Criar o script

1. Abra <https://script.google.com> e clique em **Novo projeto**.
2. Apague o conteúdo do `Código.gs` e cole tudo de [`apps-script/Codigo.gs`](apps-script/Codigo.gs).
3. Renomeie o projeto para `Bon Sample Store` (canto superior esquerdo).

### 3.2. Como o sample chega

O arquivo vai **anexado no email**. O link do Drive só aparece quando o arquivo é
grande demais para caber (o Gmail corta em 25 MB) — aí o script libera o link
automaticamente e explica no email por que veio assim.

Detalhe bom disso: enquanto o sample vai anexado, o arquivo **não precisa ser público
no Drive**. Ele só é compartilhado se for grande demais para anexar.

### 3.3. Configurar

No topo do arquivo, ajuste o bloco `CONFIG`:

| Campo | O que colocar |
|---|---|
| `SITE_URL` | o endereço do seu GitHub Pages, **com barra no final** |
| `STORE_NAME` | o nome que aparece como remetente |
| `CREDITS_PDF_ID` | o ID do PDF de créditos no Drive (pode deixar vazio por enquanto) |
| `LOG_SHEET_ID` | ID de uma planilha, se quiser registro dos downloads |
| `ADMIN_TOKEN` | troque por qualquer senha difícil |

O **ID de um arquivo do Drive** é o pedaço do meio do link:

```
https://drive.google.com/file/d/1JVmSrhaeawLz-z6B9c3bLZv9lYxlCVmC/view
                               └──────── este pedaço ────────┘
```

### 3.4. Autorizar

No editor, escolha a função **`testarEnvio`** e clique em **Executar**.
O Google vai pedir permissão — é normal, o script é seu:

> "Este app não foi verificado" → **Avançado** → **Acessar Bon Sample Store (não seguro)**

Isso aparece porque o app é particular e não passou pela revisão do Google.
Depois de autorizar, `testarEnvio` manda o primeiro sample do catálogo
para o seu próprio email. Se ele chegar, está tudo certo.

### 3.5. Publicar como web app

1. **Implantar → Nova implantação**
2. Tipo: **App da Web**
3. Executar como: **Eu**
4. Quem pode acessar: **Qualquer pessoa** ← precisa ser este
5. **Implantar** e copie a URL, que termina em `/exec`

### 3.6. Colar a URL no site

Em [`data/config.js`](data/config.js):

```js
apiUrl: "https://script.google.com/macros/s/AKfycb....../exec",
```

Faça commit, suba, e o botão de download passa a enviar email de verdade.

### Atualizando o script depois

O Apps Script roda uma **cópia** do `Codigo.gs` que vive no Google — mudar o arquivo
aqui no repositório não muda nada lá. Quando eu ajustar o backend, faça assim:

1. No editor do Google, clique na linha do divisor `ATUALIZANDO O SCRIPT?`
2. **Ctrl+Shift+End** — seleciona daquela linha até o fim do arquivo
3. Cole o código novo por cima (tudo a partir do divisor, no arquivo daqui)
4. **Ctrl+S** para salvar
5. **Implantar → Gerenciar implantações → ✏️ → Versão: Nova versão → Implantar**

O bloco `CONFIG`, que fica acima do divisor, não é tocado — suas configurações continuam lá.

> Use sempre *Gerenciar implantações → Nova versão*. Se criar uma implantação nova do
> zero, a URL muda e você precisa atualizar o `config.js` também.

### 3.7. Limpeza automática (opcional)

No editor: **Acionadores** (o reloginho) → **Adicionar acionador** →
função `limparContadoresAntigos`, baseado em tempo, diário. Isso apaga os
contadores de limite diário de dias anteriores.

---

### 3.8. Ligar com o site do BONBAP

**Do site de samples para o BONBAP:** preencha em [`data/config.js`](data/config.js):

```js
mainSiteUrl: "https://bonbap.com.br",
```

Aparece um botão `BONBAP` no canto superior direito. Enquanto estiver vazio, o botão fica escondido.

**Do BONBAP para o site de samples:** cole este bloco onde quiser no seu site —
é HTML puro, funciona em Wix, Squarespace, WordPress ou site feito à mão:

```html
<a href="https://SEU-USUARIO.github.io/bon-sample-store/"
   style="display:inline-flex;align-items:center;gap:12px;padding:16px 24px;
          background:#26262b;border:1px solid #ff8a00;border-radius:8px;
          color:#eeeef2;text-decoration:none;font-family:system-ui,sans-serif">
  <span style="width:34px;height:34px;border-radius:7px;background:#ff8a00;
               color:#1a1a1c;font-weight:800;font-size:19px;
               display:grid;place-items:center">B</span>
  <span>
    <b style="display:block;font-size:15px">SAMPLE STORE</b>
    <small style="color:#9a9aa4">samples, melodias e drumkits · de graça</small>
  </span>
</a>
```

---

## 4. O painel (`/admin.html`)

É por aqui que você mexe na loja no dia a dia, sem abrir terminal nenhum.
Abra `https://SEU-USUARIO.github.io/bon-sample-store/admin.html`.

O painel grava direto no repositório pela API do GitHub. Para isso ele precisa
de um **token**, que fica guardado só no seu navegador.

### 4.1. Criar o token (uma vez)

1. Abra <https://github.com/settings/personal-access-tokens/new>
2. **Token name:** `painel sample store`
3. **Repository access:** *Only select repositories* → escolha `bon-sample-store`
4. **Permissions → Repository permissions → Contents:** mude para **Read and write**
5. **Generate token** e copie o código

Cole o token na tela de entrada do painel. Ele fica no `localStorage` deste
navegador e só é enviado para o próprio GitHub.

> A página `admin.html` é pública, como todo arquivo do GitHub Pages — mas ela
> não faz nada sem um token com permissão de escrita no seu repositório.
> Em computador compartilhado, clique em **SAIR** ao terminar.

### 4.2. O que dá para fazer

| Aba | O que faz |
|---|---|
| **SAMPLES** | reordenar com ▲▼, editar nome/BPM/tom/cor/descrição, tirar do ar sem apagar, apagar de vez |
| **PASTAS** | criar, renomear e apagar as categorias do browser da esquerda |
| **+ NOVO SAMPLE** | arrastar o arquivo: ele gera o preview, desenha a onda, descobre BPM e tom, e publica |
| **DOWNLOADS** | quem pediu qual sample e quando, vindo do log do Apps Script |

As alterações ficam pendentes até você clicar em **SALVAR** — aí vira um commit
e o site se reconstrói em cerca de um minuto. Publicar um sample novo salva na hora.

### 4.3. Sobre o preview que o painel gera

O navegador não tem um codificador de MP3, então:

- **arquivo já comprimido e menor que 4 MB** (MP3, M4A, OGG) → vai como está, sem reencodar
- **WAV, FLAC, AIFF** → vira um WAV mono na qualidade que você escolher
  (24 kHz menor, 32 kHz equilibrado, 44.1 kHz melhor)

Um WAV mono de 32 kHz fica em torno de 60 KB por segundo. Se quiser previews
bem menores, use a ferramenta em Python abaixo, que faz MP3 de verdade com o
ffmpeg — as duas escrevem no mesmo catálogo e podem ser usadas juntas.

---

## 5. Adicionar um sample pelo terminal (alternativa)

Suba o WAV para o seu Google Drive, deixe como **"qualquer pessoa com o link"**,
copie o ID e rode:

```bash
python tools/preparar-sample.py "C:/caminho/Meu Sample.wav" --drive-id 1AbC...xyz --adicionar
```

O script sozinho:

- gera `previews/<id>.mp3` (o que o site toca)
- calcula a forma de onda
- lê duração, canais, taxa de amostragem e bits do arquivo
- **descobre o BPM pela duração do loop** e o tom pelo nome do arquivo
- escreve tudo no `data/samples.json`

Opções úteis:

```bash
--nome "Triunfo (Brass)"     # nome que aparece no site
--categoria Melodias         # vira uma pasta no browser da esquerda
--tipo melody                # kick, 808, snare, clap, hat, perc, melody, pluck, vocal, fx
--tags "brass,cinematico"
--descricao "..."
--bpm 111 --tom Dm           # força, se a detecção automática errar
--cor "#ffb04a"
```

Depois é só `git add . && git commit && git push`.

> A detecção de BPM funciona porque um loop fechado tem duração exata:
> `compassos × 4 × 60 ÷ duração`. No sample de teste, o nome dizia "11bpm" (typo),
> mas 34,59 s dão exatamente 16 compassos a **111 BPM** — e o script corrigiu sozinho.

Precisa do [ffmpeg](https://ffmpeg.org/download.html) instalado e no PATH.

---

## 6. Limites (tudo em conta grátis)

| | Limite |
|---|---|
| Emails por dia (Gmail comum) | **100** destinatários |
| Emails por dia (Google Workspace) | 1.500 |
| Anexo no email | 25 MB (o script anexa até 20 MB e manda link acima disso) |
| Repositório no GitHub Pages | 1 GB — dá uns 1.800 previews de 30 s |
| Banda do GitHub Pages | 100 GB/mês |

O script já tem trava de spam: campo-isca invisível para robôs, 40 segundos entre
pedidos do mesmo email e 25 downloads por email por dia.

---

## 7. O que tem em cada pasta

```
index.html              a loja
admin.html              o painel de administração
assets/css/fl.css       o visual do FL Studio
assets/js/app.js        lista de samples, detalhes, teclado, modal de download
assets/js/audio.js      tocador de sample (Web Audio)
assets/js/synth.js      som sintetizado para as linhas de exemplo
assets/js/admin.js      o painel: GitHub, preview no navegador, formulários
assets/css/admin.css    visual do painel
data/samples.json       o catálogo — o coração do site
data/config.js          onde vai a URL do Apps Script
previews/               MP3 leves que a página toca
apps-script/Codigo.gs   o backend que manda os emails
tools/preparar-sample.py  prepara um sample novo
docs/creditos.pdf       o PDF de créditos (você ainda vai fazer)
```

---

## 8. Falta fazer

- [ ] O PDF de créditos em `docs/creditos.pdf` (o link no modal já aponta para lá)
- [ ] Trocar as 4 linhas marcadas como **DEMO** pelos seus samples de verdade
- [ ] Publicar no GitHub Pages e colar a `apiUrl` no `config.js`
- [ ] Criar o token do GitHub e entrar no painel
- [ ] Criar a planilha de log e colar o ID em `LOG_SHEET_ID` (para a aba DOWNLOADS)
