// Carrega as variáveis de ambiente do arquivo .env
require('dotenv').config();

// Dependências
const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const path = require('path');
// Importação das bibliotecas Client API
const { Client, LocalAuth } = require('whatsapp-web.js'); 
const qrcode = require('qrcode'); 
const fs = require('fs'); // Para lidar com o arquivo JSON local

// --- Variáveis de Configuração Lidas do .env ---
const PORT = process.env.PORT || 3000;
const KANZAP_APP_ID = process.env.APP_ID || "default-kanzap-app-id"; 
// Usaremos o DUMMY_USER_ID para persistir todos os chats, pois é um cenário monousuário.
const DUMMY_USER_ID = process.env.DUMMY_USER_ID || "default-kanzap-user-id";


// --- Configuração do Firebase Admin SDK ---
let db;
try {
    // Tenta ler o arquivo JSON da chave de serviço
    const serviceAccountKeyPath = path.resolve(__dirname, 'serviceAccountKey.json');
    // Verifica se o arquivo existe antes de tentar carregar
    if (!fs.existsSync(serviceAccountKeyPath)) {
        throw new Error(`Arquivo de chave de serviço não encontrado: ${serviceAccountKeyPath}`);
    }
    const serviceAccountKey = require(serviceAccountKeyPath); 
    
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccountKey)
    });
    db = admin.firestore();
    console.log("Firebase Admin SDK inicializado com sucesso.");
} catch (error) {
    console.error(`ERRO FATAL: Falha ao inicializar Firebase Admin SDK.`);
    console.error(`O caminho tentado foi: ${path.resolve(__dirname, 'serviceAccountKey.json')}`);
    console.error("Detalhes do erro:", error.message);
    process.exit(1); 
}

const app = express();

// --- Configuração do Express ---
app.use(cors({ origin: '*' })); 
app.use(express.json());

// --- CONFIGURAÇÃO DO WHATSAPP CLIENT (Client API) ---
// O Cliente será inicializado com persistência de sessão local
const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'kanzap' }),
    // Isso é crucial para evitar erros no início
    puppeteer: {
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    },
    webVersionCache: {
        type: 'remote',
        remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.2413.51.html',
    }
});

let qrCodeDataUrl = null;
let isReady = false;

// Evento: Recebimento do QR Code
client.on('qr', (qr) => {
    // Gera o QR Code como Data URL (imagem base64) para enviar ao frontend
    qrcode.toDataURL(qr, (err, url) => {
        if (err) {
            console.error('Erro ao gerar QR Code:', err);
            return;
        }
        qrCodeDataUrl = url;
        console.log("QR Code recebido. Pronto para escanear. Acesse /api/whatsapp/status no frontend.");
    });
});

// Evento: Cliente pronto (Conectado)
client.on('ready', () => {
    isReady = true;
    qrCodeDataUrl = null; // Limpa o QR Code após a conexão
    console.log('WhatsApp Client está pronto e conectado!');
});

// Evento: Desconectado
client.on('disconnected', (reason) => {
    isReady = false;
    qrCodeDataUrl = null;
    console.error('WhatsApp Client Desconectado:', reason);
    // Tenta reinicializar a sessão para obter um novo QR Code
    client.initialize(); 
});

// Evento: Recebimento de Mensagem (Atualização em tempo real do CRM)
client.on('message', async message => {
    
    // --- NOVO LOG DE DEBBUG ---
    console.log(`[WHATSAPP MESSAGE IN] Recebida nova mensagem de: ${message.from}. Conteúdo: ${message.body.substring(0, 50)}...`);
    // -------------------------
    
    const contactId = message.from; 
    const textContent = message.body;
    
    // Ignora status, mensagens vazias e mensagens enviadas por este cliente (espelho)
    if (message.isStatus || message.fromMe || !textContent) {
        console.log(`[WHATSAPP MESSAGE IN] Ignorada (Status, Vazia ou Própria).`);
        return;
    }

    // Lógica para encontrar/criar chat no Firestore (usando DUMMY_USER_ID)
    // CORREÇÃO: Tenta encontrar o chat existente
    let chat = await findChatByContactId(DUMMY_USER_ID, contactId);

    // Usa o timestamp real do WhatsApp ou o tempo atual
    const messageTimestamp = new Date().toISOString(); 

    // NOVO: Determina o tipo de contato para salvar no Firestore (Correção do Erro 3)
    const isGroup = contactId.includes('@g.us');
    const contactType = isGroup ? 'Grupo' : 'Contato';


    if (!chat) {
        // Se não existir, cria um novo chat
        let contactName = '';
        
        if (isGroup) {
            // Se for um grupo, tentamos obter o nome do grupo
            try {
                const wWebChat = await client.getChatById(contactId);
                contactName = wWebChat.name || 'Novo Grupo (Sem Nome)';
            } catch (e) {
                 contactName = 'Novo Grupo';
            }
        } else {
             // Novo Contato: usa o ID limpo (número)
             // Ajuste: Remove @c.us e +, deixando apenas o número
             contactName = contactId.replace('@c.us', '').replace('+', '');
        }

        // NOVO: Passa o contactType
        await createNewChatFromWebhook(DUMMY_USER_ID, contactId, contactName, contactType, textContent, messageTimestamp);
        console.log(`[WHATSAPP MESSAGE IN] Novo chat criado para ${contactId}. Tipo: ${contactType}. Nome inicial: ${contactName}`);
    } else {
        // Se existir, adiciona a mensagem ao histórico e move para a caixa de entrada
        const newEntry = { role: 'client', message: textContent, timestamp: messageTimestamp };
        
        // NOVO: Atualiza apenas o tipo se ele não estiver definido ou se for um ID de grupo recém-recebido.
        let updates = {
            chatHistory: admin.firestore.FieldValue.arrayUnion(newEntry),
            lastMessage: textContent,
            lastActive: admin.firestore.FieldValue.serverTimestamp(),
            isNew: true, // Notificação para o frontend
            status: 'inbox' // Manda para a Coluna Fixa: Caixa de Entrada
        };

        // Garante que o tipo de contato seja persistido/atualizado
        if (chat.data.contactType !== contactType) {
            updates.contactType = contactType;
        }

        await getChatDocRef(DUMMY_USER_ID, chat.id).update(updates);
        console.log(`[WHATSAPP MESSAGE IN] Chat existente ${chat.id} atualizado e movido para inbox.`);
    }
});

// Inicializa o cliente WhatsApp
client.initialize(); 

// --- FUNÇÕES DE UTILITY DO FIRESTORE ---

function getUserChatsCollectionRef(userId) {
    return db.collection(`artifacts/${KANZAP_APP_ID}/users/${userId}/kanzap_chats`);
}

function getChatDocRef(userId, chatId) {
    return db.doc(`artifacts/${KANZAP_APP_ID}/users/${userId}/kanzap_chats/${chatId}`);
}

async function findChatByContactId(userId, contactId) {
    const chatsRef = getUserChatsCollectionRef(userId);
    
    // 1. Normalização do ID (Remove símbolos comuns e sufixos)
    const rawId = contactId.replace('@c.us', '').replace('@g.us', '').replace('+', '');
    
    const possibleIds = [];

    // 2. Adiciona o ID original (como foi recebido)
    possibleIds.push(contactId);

    // 3. Se for um ID de telefone (não de grupo), tenta variações de prefixo
    if (!contactId.includes('@g.us')) {
        // Formato raw (apenas números)
        possibleIds.push(rawId); 
        
        // Formato WWebJS (com @c.us)
        possibleIds.push(`${rawId}@c.us`);

        // Adiciona prefixo 55 (Brasil) se não estiver lá, para maior compatibilidade
        if (!rawId.startsWith('55') && rawId.length >= 10) { 
            possibleIds.push(`55${rawId}`);
            possibleIds.push(`55${rawId}@c.us`);
        }
    } else {
         // Para grupos, também tentamos o ID limpo (embora menos comum)
        possibleIds.push(`${rawId}@g.us`);
    }
    
    // Filtra duplicados e valores vazios (Embora a query 'in' seja limitada a 10)
    const uniquePossibleIds = [...new Set(possibleIds)].filter(Boolean);

    try {
        // CORREÇÃO: Faz a busca por todos os formatos possíveis
        const snapshot = await chatsRef
            .where('contactId', 'in', uniquePossibleIds) 
            .limit(1) 
            .get();

        if (!snapshot.empty) {
            const doc = snapshot.docs[0];
            console.log(`[FIREBASE SEARCH] Chat encontrado com ID: ${doc.id} usando variações de ${contactId}`);
            return { id: doc.id, data: doc.data() };
        }
        console.log(`[FIREBASE SEARCH] Nenhum chat encontrado para ${contactId}. Tentando criar um novo.`);
        return null;
    } catch (e) {
        // Se a consulta falhar (ex: problemas de índice do Firebase), isso deve alertar
        console.warn(`[FIREBASE ERROR] Erro ao buscar chat por contactId no Firestore: ${e.message}.`);
        return null; 
    }
}

// CORREÇÃO: Adicionando contactType como parâmetro
async function createNewChatFromWebhook(userId, contactId, contactName, contactType, initialMessage, timestamp) {
    const chatsRef = getUserChatsCollectionRef(userId);
    
    // O nome do contato agora vem de fora, baseado na lógica mais complexa (número/nome do grupo)
    const defaultName = contactName || 'Novo Chat Desconhecido';
    
    const newChatData = {
        contactName: defaultName,
        status: 'inbox', 
        contactType: contactType, // NOVO: Salva o tipo (Contato ou Grupo)
        contactId: contactId, // Salva o ID original (que é o que o WWebJS usa para enviar)
        lastMessage: initialMessage,
        lastActive: admin.firestore.FieldValue.serverTimestamp(),
        isNew: true,
        // NOVO: Adiciona a flag isGroup, usada no frontend para filtragem
        isGroup: contactType === 'Grupo', 
        clientData: {
            fullName: defaultName,
            cpfCnpj: '',
            description: `Primeiro contato via WhatsApp.`,
            caseStatus: 'Em Análise',
            notifications: [],
        },
        chatHistory: [
            { role: 'client', message: initialMessage, timestamp: timestamp }
        ]
    };

    const newDocRef = await chatsRef.add(newChatData);
    console.log(`[Firestore] Novo chat criado pelo WhatsApp Client: ${newDocRef.id}`);
    return { id: newDocRef.id, data: newChatData };
}

// --- ROTAS DA API ---

// 1. ROTA para obter o status e o QR Code (chamada pelo frontend)
app.get('/api/whatsapp/status', (req, res) => {
    if (isReady) {
        return res.json({ status: 'ready', message: 'Conectado ao WhatsApp!' });
    }
    if (qrCodeDataUrl) {
        // Envia o QR Code para o frontend exibir
        return res.json({ status: 'qr', qrCode: qrCodeDataUrl, message: 'Escaneie o QR Code' });
    }
    
    res.json({ status: 'loading', message: 'Aguardando o cliente inicializar.' });
});

// 2. ROTA para ENVIAR mensagens (chamada pelo frontend)
app.post('/api/whatsapp/send-message', async (req, res) => {
    // No cenário Monousuário, o DUMMY_USER_ID é usado.
    const { contactId, text } = req.body; 

    if (!isReady) {
        return res.status(503).send({ success: false, error: "O Cliente WhatsApp não está conectado (Escaneie o QR Code)." });
    }
    if (!contactId || !text) {
        return res.status(400).send({ success: false, error: "Parâmetros obrigatórios faltando (contactId e text)." });
    }

    try {
        // O contactId do WWebJS DEVE ter o sufixo '@c.us' ou '@g.us' para enviar
        const fullContactId = contactId.includes('@c.us') || contactId.includes('@g.us') ? contactId : `${contactId}@c.us`; 
        
        // 1. Envia a mensagem via WhatsApp Client
        const response = await client.sendMessage(fullContactId, text);
        
        console.log(`[WhatsApp OUT] Mensagem enviada via Client API para ${fullContactId}. ID: ${response.id.id}`);
        
        // 2. Atualiza o Firestore (garantindo que a mensagem de saída seja persistida)
        // Usa o contactId ORIGINAL (sem a correção do "@c.us" do frontend) para buscar
        const chat = await findChatByContactId(DUMMY_USER_ID, contactId);
        if (chat) {
             // Marca a mensagem como 'sent' e o chat como não novo (não é novidade para o advogado)
             const newEntry = { role: 'lawyer', message: text, timestamp: new Date().toISOString(), status: 'sent', messageId: response.id.id };
             await getChatDocRef(DUMMY_USER_ID, chat.id).update({
                chatHistory: admin.firestore.FieldValue.arrayUnion(newEntry),
                lastMessage: text,
                lastActive: admin.firestore.FieldValue.serverTimestamp(),
                isNew: false 
            });
            console.log(`[Firestore OUT] Histórico do chat ${chat.id} atualizado com mensagem de saída.`);
        }

        res.status(200).send({ success: true, messageId: response.id.id, userId: DUMMY_USER_ID, contactId: contactId });

    } catch (error) {
        console.error("Erro ao enviar mensagem pelo WhatsApp:", error.message);
        res.status(500).send({ success: false, error: `Falha ao enviar mensagem: ${error.message}. Verifique o número de destino.` });
    }
});


// --- INICIALIZAÇÃO DO SERVIDOR ---
app.listen(PORT, () => {
    console.log(`Servidor KanZap Backend rodando na porta ${PORT}`);
    console.log(`Modo: WhatsApp Client API (whatsapp-web.js) - MONOUSUÁRIO (${DUMMY_USER_ID})`);
    console.log(`Status de Conexão: http://localhost:${PORT}/api/whatsapp/status`);
});