# Aplicativo Malena Marques (PWA + Supabase)

Agenda, clientes e financeiro — um aplicativo web instalável que funciona em
**iPhone, iPad, Android e computador**, com os dados guardados na **nuvem**
(Supabase). Assim os dados **não correm risco de sumir** ao limpar o navegador,
trocar de aparelho ou perder o tablet.

---

## O que ele faz

- **Agenda:** marca a cliente com **um ou vários procedimentos** na mesma visita,
  data, horário e **valor**, já com a **forma de pagamento**. O campo **Cliente**
  é uma **busca** (digite o nome, telefone ou Instagram e escolha na lista),
  então não precisa rolar. Em **Procedimentos**, digite/toque para **adicionar**
  cada procedimento que a cliente fez — cada um entra com o **valor sugerido** e
  o **valor total é a soma**, somando também o **tempo** de cada um (dá para
  ajustar o valor de cada item ou remover com **×**). Cada item também tem um
  campo de **quantidade** — para casos como **reposição de unha**, é só colocar
  **2 unhas / 3 unhas** e o valor **soma sozinho** (ex.: 2 × R$ 25,00 = R$ 50,00,
  com o “= R$ 50,00” aparecendo na própria linha). Se for
  cartão, o app mostra a **taxa** e o **valor
  líquido** que você recebe. Dá para dar **desconto por porcentagem** (o app
  calcula o valor final e a taxa do cartão já sai sobre o valor com desconto).
  Em **Quem recebe?** escolhe **Direto** (a cliente paga pra você) ou **Pelo
  salão** (o salão recebe, fica com a comissão e repassa na quinzena). Também
  marca como **pago/recebido** na hora ou depois (botão **Receber**).
  - **Comanda (várias pessoas):** se atende **mãe e filha** (ou mais gente) na
    mesma visita, escolha o cliente principal e, em cada procedimento, escreva
    **para quem** ele é (campo *"para quem?"*). Fica tudo **numa comanda só**,
    com **um total e um pagamento**, e o financeiro conta o valor de cada pessoa.
- **Lista da Agenda separada por dia e por abas:** navegação de **dia**
  (◀ ▶ + atalhos **Hoje / Amanhã / Todos os dias**), mostrando **só as clientes
  daquele dia** e com **cabeçalho por dia** na visão "Todos os dias". Dentro do
  dia, as abas **Agendados** (o que ainda vai atender), **Atendidos** (o que já
  fez) e **Todos**, cada uma com **contador**. A busca por
  cliente/procedimento funciona dentro da aba escolhida. A separação usa a
  **Situação** do atendimento (Atendido x Agendado).
- **Financeiro (detalhado) por mês (uma "página" por mês):** navegação ◀ ▶ entre
  meses, com **faturado bruto**, **taxas do cartão**, **comissão do salão**,
  **recebido líquido**, **a receber**, **despesas** e **lucro**; detalhamento
  **por forma de pagamento**, **por cliente**, **por procedimento** (cada
  procedimento de um atendimento entra separado) e **descontos concedidos**; uma
  seção **A receber do salão (por quinzena)** com botão **Receber**; uma lista de
  **Recebimentos** com abas **Todos / A receber / Já recebidos** (com contadores,
  para separar o que ainda falta receber do que já entrou; cada item tem os botões
  **Receber / Editar / Excluir**); e um cartão
  de **Fechamento do mês** (atendimentos, bruto, taxas, comissão, líquido, a
  receber, despesas, lucro, ticket médio) com **Imprimir / PDF** para fechar o
  caixa. O mês passado aparece marcado como **"Mês encerrado"** (é só um rótulo:
  os lançamentos continuam editáveis). Registra as **despesas** aqui.
- **Procedimentos:** cadastro próprio (nome, **valor** e **tempo**). Na Agenda, ao
  adicionar o procedimento, o **valor já vem preenchido**.
- **Produtos (vendas):** tela separada para registrar os **produtos vendidos** —
  **para quem** você vendeu, **data** e os **produtos**. Pode vender **vários produtos
  numa mesma venda** (uma "comanda"): é só ir adicionando cada produto, com
  **quantidade** por linha (ex.: 1 shampoo + 2 condicionadores) — o valor soma sozinho.
  A comissão é fixa: **10% para você**, o resto fica com o salão. Traz os cartões
  **Vendido no mês**, **Sua comissão (10%)** e **Fica com o salão**, a lista de
  **vendas do mês** (com busca) e o cadastro **Meus produtos** (nome + valor). As
  comissões entram no **A receber do salão (quinzena)** junto com os atendimentos
  e aparecem no **Financeiro** e no **fechamento do mês**. O valor da comissão
  pode ser ajustado em `COMISSAO_PRODUTO` no `js/config.js`.
  > Requer rodar **`sql/schema-produtos.sql`** uma vez no Supabase (cria as
  > tabelas `produtos` e `vendas`; a coluna `vendas.itens` guarda os vários
  > produtos de cada venda). Antes disso, a aba abre vazia e avisa para
  > rodar o SQL — o resto do app continua funcionando normalmente. Se a tabela
  > `vendas` já existir sem a coluna `itens`, o app avisa para rodar o SQL de
  > novo (a venda continua sendo salva, com os nomes e o total).
- **Ajustes:** as **porcentagens do cartão** — débito e uma **tabela de crédito
  com o % para cada número de parcelas** (1x, 2x, 3x) — e a **comissão do salão
  (%)**, tudo editável dentro do app.
- **Clientes** e **Backup** (JSON/CSV).

## Como funciona (resumo)

- **Nuvem = fonte da verdade.** Tudo é salvo no Supabase (PostgreSQL).
- **Login** por e-mail e senha (só quem tem a conta vê os dados).
- **Sem internet:** o app abre em **modo somente leitura** e avisa. Os botões de
  salvar ficam bloqueados até a conexão voltar.
- **Backup:** botões para exportar os dados em **JSON** e **CSV**.
- **Custo:** R$ 0 para começar (Supabase grátis + hospedagem estática grátis).

---

## Passo a passo (primeira vez)

### 1. Criar o projeto no Supabase
1. Acesse <https://supabase.com> e crie uma conta gratuita.
2. Crie um **New project** (escolha nome, senha do banco e região).

### 2. Criar as tabelas
1. No painel do projeto, abra **SQL Editor** → **New query**.
2. Cole todo o conteúdo de **`sql/schema.sql`** e clique em **Run**.
   Isso cria as tabelas `clientes`, `procedimentos`, `agendamentos`,
   `lancamentos` e `ajustes`, as regras de segurança (RLS) e os índices.

### 3. Criar o usuário da clínica
1. Vá em **Authentication** → **Users** → **Add user** → **Create new user**.
2. Informe o **e-mail** e uma **senha forte** e marque para confirmar o e-mail.
   Esse é o login que será usado no aplicativo.
3. Em **Authentication** → **Providers** → **Email**, deixe **desabilitado** o
   cadastro público (*Enable sign ups*), para ninguém de fora criar conta.

### 4. Conectar o aplicativo ao Supabase
1. No painel, abra **Project Settings** → **API**.
2. Copie a **Project URL** e a chave **anon public**.
3. Abra o arquivo **`js/config.js`** e cole nos campos:
   ```js
   SUPABASE_URL: "https://SEU-PROJETO.supabase.co",
   SUPABASE_ANON_KEY: "eyJhbGciOi...",

   ```
   > A chave `anon` é pública de propósito — a proteção real é o RLS + o login.

### 5. Personalizar a identidade
No **`js/config.js`** ajuste: `APP_NOME`, `APP_SUBTITULO`, `COR_PRINCIPAL`,
`COR_PRINCIPAL_ESCURA`, `COR_DOURADO`, `COR_FUNDO`, `PROFISSIONAIS`, `FORMAS`,
`PARCELAS`, `TAXAS_CARTAO` e as listas de categorias/procedimentos.
As **taxas do cartão** também podem ser alteradas dentro do app, na aba
**Ajustes**, e os **procedimentos** (nome, valor e tempo) na aba
**Procedimentos** — tudo fica salvo na nuvem.
Para os ícones e o nome instalado, ajuste também:
- `manifest.webmanifest` → `name`, `short_name`, `theme_color`;
- `index.html` → `<title>`, `apple-mobile-web-app-title` e `theme-color`;
- gere os ícones com:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/make-icons.ps1
  ```
  (edite a cor e a letra no topo do script, se quiser).

### 6. Testar no computador
```powershell
node scripts/serve.js
```
Depois abra <http://localhost:4173> e faça login com o usuário criado no passo 3.

---

## Publicar (colocar no ar)

Precisa de **HTTPS** para instalar como app. Qualquer opção gratuita serve,
basta publicar a **pasta do projeto**:

- **Netlify Drop**: <https://app.netlify.com/drop> — arraste a pasta e pronto.
- **Cloudflare Pages** ou **Vercel** — conecte um repositório ou envie a pasta.
- **GitHub Pages** — publique o repositório como site.

> Não é preciso "buildar" nada: são arquivos estáticos.

## Instalar no aparelho

- **iPhone/iPad (Safari):** abra o endereço → botão **Compartilhar** →
  **Adicionar à Tela de Início**.
- **Android (Chrome):** abra o endereço → menu **⋮** → **Instalar aplicativo**.

Vira um ícone na tela, abre em tela cheia e funciona offline (casco do app).

---

## Backup e restauração

- **Backup → Exportar backup (JSON)** baixa um arquivo com tudo.
- **Backup → Exportar CSV** gera a planilha dos movimentos (Excel).
- **Backup → Restaurar/importar** lê um JSON e faz *upsert* na nuvem
  (adiciona/atualiza os registros, sem apagar o resto).

> Mesmo com tudo na nuvem, exporte um backup de vez em quando e guarde no
> Google Drive, no e-mail ou em outro app.

---

## Segurança

- Cada conta só acessa os **próprios dados** (políticas RLS por `user_id`).
- Use **senha forte** e mantenha o **cadastro público desativado**.
- A chave `anon` pode ficar no código: sem login válido ela não dá acesso a nada.
- Nunca coloque a chave **`service_role`** no aplicativo.

---

## Estrutura do projeto

```
index.html              tela (login, app, modal)
manifest.webmanifest    identidade do app instalável
sw.js                   service worker (abre offline)
css/styles.css          visual
js/config.js            <- configurações (Supabase, nome, cores, listas)
js/app.js               regras e telas
js/vendor/supabase.js   biblioteca do Supabase (local, sem depender de CDN)
icons/                  ícones do app
sql/schema.sql          banco de dados (rode no Supabase)
sql/schema-produtos.sql dados dos produtos/vendas (rode no Supabase)
scripts/serve.js        servidor local para testar
scripts/make-icons.ps1  gera os ícones
scripts/build-previa.js gera previa/malena-previa.html (arquivo único de prévia)
previa/                 imagens e arquivo de prévia para mostrar à cliente
```

---

## Problemas comuns

- **"Configuração" em vez do login:** faltou preencher `js/config.js`.
- **Faixa "Sem internet":** o aparelho está offline; reconecte para salvar.
- **Erro ao entrar:** confira e-mail/senha e se o usuário foi criado no Supabase.
- **Não instala no iPhone:** use o **Safari** (não o Chrome) e o endereço **HTTPS**.
