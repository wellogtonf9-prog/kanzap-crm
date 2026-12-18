<div align="center">

# 💬 KanZap CRM

**Atendimento de WhatsApp organizado em Kanban: cada conversa vira um cartão, com prazos, anotações e respostas rápidas.**

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black) ![Node.js](https://img.shields.io/badge/Node.js-5FA04E?logo=nodedotjs&logoColor=white) ![Firebase](https://img.shields.io/badge/Firebase-FFCA28?logo=firebase&logoColor=black) ![WhatsApp](https://img.shields.io/badge/whatsapp--web.js-25D366?logo=whatsapp&logoColor=white)

</div>

---

## O que tem

- **Kanban de conversas**: arraste os contatos entre colunas (novo, em atendimento, aguardando, concluído). As colunas são editáveis.
- **Conexão com o WhatsApp** por QR Code, direto no painel.
- **Respostas rápidas** e **mensagens favoritas** para não digitar a mesma coisa toda hora.
- **Diário do caso**: anotações por contato.
- **Prazos e audiências**: alerta dos compromissos urgentes.
- Login por e-mail e senha, dados no Firestore.

## Como rodar

1. Crie um projeto no Firebase com **Authentication (e-mail/senha)** e **Firestore**.
2. Em `index.html`, troque o bloco `providedFirebaseConfig` pelos dados do seu app web do Firebase.
3. Baixe a chave de conta de serviço do Firebase (Configurações do projeto > Contas de serviço) e salve como `serviceAccountKey.json` na pasta do projeto. **Esse arquivo é secreto e nunca deve ir para o GitHub** (já está no `.gitignore`).
4. Rode o servidor:

```bash
npm install
node server.js
```

O servidor fica em `http://localhost:3000` e liga o painel ao WhatsApp. Abra o `index.html` no navegador (ou publique em qualquer hospedagem estática), entre com sua conta e use **Conectar WhatsApp** para escanear o QR Code.

> O servidor usa o [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), que não é uma API oficial do WhatsApp. Use com moderação.

---

<div align="center"><sub>Feito por <a href="https://github.com/wellogtonf9-prog">Wellington Ferreira</a></sub></div>
