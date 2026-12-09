'use strict';

// Testes do /gerar-pix com o banco simulado (axios mockado).
// - Sicoob: o comportamento de producao nao pode mudar.
// - Sicredi: fluxo do Guia Tecnico (token Basic reaproveitado, chave por
//   variavel, modalidadeAlteracao 0).
// - Segredo compartilhado com a Edge Function.

jest.mock('axios');
const axios = require('axios');
const request = require('supertest');

const b64 = (s) => Buffer.from(s).toString('base64');

process.env.SICOOB_CERT_CONTENT = b64('cert-sicoob');
process.env.SICOOB_KEY_CONTENT = b64('key-sicoob');
process.env.SICOOB_CLIENT_ID = 'client-sicoob';
process.env.SICREDI_CERT_CONTENT = b64('cert-sicredi');
process.env.SICREDI_KEY_CONTENT = b64('key-sicredi');
process.env.SICREDI_CLIENT_ID = 'id-sicredi';
process.env.SICREDI_CLIENT_SECRET = 'segredo-sicredi';

const app = require('./server');
const sicredi = require('./providers/sicredi');

const payload = { valor: '150.00', cpf: '987.654.321-00', nome: 'José Ângelo' };
const gerar = (corpo = payload, cabecalhos = {}) =>
  request(app).post('/gerar-pix').set(cabecalhos).send(corpo);

beforeEach(() => {
  jest.clearAllMocks();
  axios.mockReset();
  delete process.env.PIX_PROVEDOR;
  delete process.env.BACKEND_SHARED_SECRET;
  delete process.env.SICOOB_CHAVE_PIX;
  process.env.SICREDI_CHAVE_PIX = 'chave-sicredi@exemplo.com';
  delete process.env.SICREDI_BASE_URL;
  sicredi._reiniciarParaTestes();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('Sicoob (padrao, comportamento de producao)', () => {
  test('sem PIX_PROVEDOR usa o Sicoob, com o mesmo corpo de antes', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx1', pixCopiaECola: 'copia-e-cola' } });

    const resposta = await gerar();

    expect(resposta.status).toBe(200);
    expect(resposta.body.txid).toBe('tx1');
    expect(resposta.body.pixCopiaECola).toBe('copia-e-cola');
    expect(resposta.body.qrcode).toMatch(/^data:image\/png;base64,/);

    const [token, cob] = axios.mock.calls.map(([c]) => c);
    expect(token.url).toBe(
      'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token'
    );
    expect(token.data).toContain('client_id=client-sicoob');
    expect(cob.url).toBe('https://api.sicoob.com.br/pix/api/v2/cob');
    expect(cob.data).toEqual({
      calendario: { expiracao: 3600 },
      devedor: { cpf: '98765432100', nome: 'Jose Angelo' },
      valor: { original: '150.00' },
      chave: '61092027000146',
      solicitacaoPagador: 'Inscricao Metanoia Radical',
    });
    for (const [c] of axios.mock.calls) expect(c.httpsAgent).toBeDefined();
  });

  test('consulta a cobranca quando o copia e cola nao vem na criacao', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx2', pixCopiaECola: '' } });
    axios.mockResolvedValueOnce({ data: { brcode: 'brcode-consulta' } });

    const resposta = await gerar();

    expect(resposta.status).toBe(200);
    expect(resposta.body.pixCopiaECola).toBe('brcode-consulta');
    expect(axios.mock.calls[2][0].url).toBe('https://api.sicoob.com.br/pix/api/v2/cob/tx2');
  });

  test('erro do banco devolve 500 sem expor o corpo do erro', async () => {
    const erro = new Error('falhou');
    erro.response = { status: 400, data: { detail: 'dado interno do banco' } };
    axios.mockRejectedValueOnce(erro);

    const resposta = await gerar();

    expect(resposta.status).toBe(500);
    expect(resposta.body).toEqual({ error: 'Erro ao criar cobrança PIX' });
  });

  test('dados incompletos devolvem 400 sem chamar o banco', async () => {
    const resposta = await gerar({ valor: '10.00' });
    expect(resposta.status).toBe(400);
    expect(axios).not.toHaveBeenCalled();
  });
});

describe('Segredo compartilhado com a Edge Function', () => {
  test('sem BACKEND_SHARED_SECRET a rota continua aberta (transicao)', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx', pixCopiaECola: 'cc' } });
    expect((await gerar()).status).toBe(200);
  });

  test('com segredo definido, chamada sem o cabecalho e recusada', async () => {
    process.env.BACKEND_SHARED_SECRET = 'segredo-forte';
    const resposta = await gerar();
    expect(resposta.status).toBe(401);
    expect(axios).not.toHaveBeenCalled();
  });

  test('com segredo definido, cabecalho errado e recusado', async () => {
    process.env.BACKEND_SHARED_SECRET = 'segredo-forte';
    expect((await gerar(payload, { 'x-metanoia-secret': 'outro' })).status).toBe(401);
  });

  test('com segredo definido, cabecalho certo passa', async () => {
    process.env.BACKEND_SHARED_SECRET = 'segredo-forte';
    axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx', pixCopiaECola: 'cc' } });
    expect((await gerar(payload, { 'x-metanoia-secret': 'segredo-forte' })).status).toBe(200);
  });
});

describe('Sicredi (PIX_PROVEDOR=sicredi)', () => {
  beforeEach(() => {
    process.env.PIX_PROVEDOR = 'sicredi';
  });

  test('pede o token com Basic e cria a cobranca no padrao Bacen', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 'tok-s', expires_in: 3599 } });
    axios.mockResolvedValueOnce({ data: { txid: 'txs', pixCopiaECola: 'cc-s' } });

    const resposta = await gerar();

    expect(resposta.status).toBe(200);
    expect(resposta.body.txid).toBe('txs');

    const [token, cob] = axios.mock.calls.map(([c]) => c);
    expect(token.url).toBe('https://api-pix.sicredi.com.br/oauth/token');
    expect(token.headers.Authorization).toBe(`Basic ${b64('id-sicredi:segredo-sicredi')}`);
    expect(token.data).toContain('grant_type=client_credentials');
    expect(token.httpsAgent.options.rejectUnauthorized).toBe(true);

    expect(cob.method).toBe('post');
    expect(cob.url).toBe('https://api-pix.sicredi.com.br/api/v2/cob');
    expect(cob.headers.Authorization).toBe('Bearer tok-s');
    expect(cob.data).toEqual({
      calendario: { expiracao: 3600 },
      devedor: { cpf: '98765432100', nome: 'Jose Angelo' },
      valor: { original: '150.00', modalidadeAlteracao: 0 },
      chave: 'chave-sicredi@exemplo.com',
      solicitacaoPagador: 'Inscricao Metanoia Radical',
    });
  });

  test('reaproveita o token entre cobrancas', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 'tok-s', expires_in: 3599 } });
    axios.mockResolvedValueOnce({ data: { txid: 'a', pixCopiaECola: 'cc' } });
    axios.mockResolvedValueOnce({ data: { txid: 'b', pixCopiaECola: 'cc' } });

    await gerar();
    await gerar();

    const pedidosDeToken = axios.mock.calls.filter(([c]) => c.url.endsWith('/oauth/token'));
    expect(pedidosDeToken).toHaveLength(1);
  });

  test('token recusado (401): pede outro e tenta de novo uma vez', async () => {
    const recusado = new Error('401');
    recusado.response = { status: 401, data: {} };
    axios.mockResolvedValueOnce({ data: { access_token: 'velho', expires_in: 3599 } });
    axios.mockRejectedValueOnce(recusado);
    axios.mockResolvedValueOnce({ data: { access_token: 'novo', expires_in: 3599 } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx', pixCopiaECola: 'cc' } });

    const resposta = await gerar();

    expect(resposta.status).toBe(200);
    expect(axios.mock.calls[3][0].headers.Authorization).toBe('Bearer novo');
  });

  test('usa a URL de homologacao quando configurada', async () => {
    process.env.SICREDI_BASE_URL = 'https://api-pix-h.sicredi.com.br/';
    axios.mockResolvedValueOnce({ data: { access_token: 't', expires_in: 3599 } });
    axios.mockResolvedValueOnce({ data: { txid: 'tx', pixCopiaECola: 'cc' } });

    await gerar();

    expect(axios.mock.calls[1][0].url).toBe('https://api-pix-h.sicredi.com.br/api/v2/cob');
  });

  test('sem chave Pix configurada, recusa sem chamar a API de cobranca', async () => {
    delete process.env.SICREDI_CHAVE_PIX;
    axios.mockResolvedValueOnce({ data: { access_token: 't', expires_in: 3599 } });

    const resposta = await gerar();

    expect(resposta.status).toBe(500);
    expect(axios.mock.calls.some(([c]) => c.url.endsWith('/cob'))).toBe(false);
  });

  test('cadastra o webhook com PUT /webhook/{chave}', async () => {
    axios.mockResolvedValueOnce({ data: { access_token: 't', expires_in: 3599 } });
    axios.mockResolvedValueOnce({ data: {} });

    await sicredi.cadastrarWebhook('https://exemplo.supabase.co/functions/v1/x/token');

    const put = axios.mock.calls[1][0];
    expect(put.method).toBe('put');
    expect(put.url).toBe(
      'https://api-pix.sicredi.com.br/api/v2/webhook/chave-sicredi%40exemplo.com'
    );
    expect(put.data).toEqual({ webhookUrl: 'https://exemplo.supabase.co/functions/v1/x/token' });
  });
});

test('PIX_PROVEDOR desconhecido devolve 500', async () => {
  process.env.PIX_PROVEDOR = 'banco-x';
  expect((await gerar()).status).toBe(500);
  expect(axios).not.toHaveBeenCalled();
});
