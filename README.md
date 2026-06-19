# ContaPro — Sistema Contábil

Backend Express + SQLite, com o front-end servido pela pasta `public/`.

## Rodar localmente

```bash
npm install
npm start
```

Abra http://localhost:3000

## Publicar no Render.com (gratuito/baixo custo)

1. Suba esta pasta para um repositório no GitHub.
2. No Render.com, clique em **New > Web Service** e conecte o repositório.
3. Configurações do serviço:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Plan:** Free (para testar) ou Starter (recomendado para uso real)
4. Para os dados NÃO serem apagados a cada deploy/restart, adicione um **Disk**
   (aba "Disks" no serviço) montado em `/data`, e defina a variável de
   ambiente:
   - `DB_PATH` = `/data/contapro.db`
5. Clique em **Deploy**. Ao terminar, o Render te dá uma URL pública
   (algo como `https://contapro-xxxx.onrender.com`) — é o seu sistema online.

Não é necessário configurar mais nada no front-end: o `index.html` detecta
automaticamente a URL da API a partir do endereço onde está sendo acessado.
