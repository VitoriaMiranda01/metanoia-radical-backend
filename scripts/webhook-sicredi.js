'use strict';

// Cadastra ou consulta o webhook do Sicredi para a chave Pix configurada.
// Roda uma vez, na maquina de quem faz a integracao, com as mesmas variaveis
// SICREDI_* do Cloud Run. Nao existe rota publica para isso, de proposito.
//
//   node scripts/webhook-sicredi.js consultar
//   node scripts/webhook-sicredi.js cadastrar https://<projeto>.supabase.co/functions/v1/sicredi-webhook-handler/<TOKEN>
//
// Homologacao: SICREDI_BASE_URL=https://api-pix-h.sicredi.com.br

require('dotenv').config();
const sicredi = require('../providers/sicredi');

async function main() {
  const [acao, url] = process.argv.slice(2);

  if (acao === 'consultar') {
    console.log(JSON.stringify(await sicredi.consultarWebhook(), null, 2));
    return;
  }
  if (acao === 'cadastrar' && url) {
    if (!url.startsWith('https://')) throw new Error('A URL do webhook precisa ser https');
    await sicredi.cadastrarWebhook(url);
    console.log('Webhook cadastrado. Conferindo:');
    console.log(JSON.stringify(await sicredi.consultarWebhook(), null, 2));
    return;
  }
  console.log('Uso: node scripts/webhook-sicredi.js consultar | cadastrar <url>');
  process.exitCode = 1;
}

main().catch((erro) => {
  const status = erro.response?.status;
  console.error('Falhou:', status ? `status ${status}` : erro.message, erro.response?.data || '');
  process.exitCode = 1;
});
