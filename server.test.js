/**
 * Teste de Exploração da Condição de Bug — Tarefa 1
 *
 * Property 1: Bug Condition — Endpoint de imagem inexistente e pixCopiaECola vazio
 *
 * Este teste DEVE FALHAR no código atual — a falha confirma que o bug existe.
 * Quando o fix for aplicado (Tarefa 3), este mesmo teste deverá PASSAR.
 *
 * Validates: Requirements 1.1, 1.2, 1.3
 */

'use strict';

// Mock do axios ANTES de qualquer require do server
jest.mock('axios');
const axios = require('axios');

// Mock do fs para evitar leitura real de certificados
jest.mock('fs', () => ({
  readFileSync: jest.fn().mockReturnValue('mock-cert-content'),
}));

// Mock das variáveis de ambiente necessárias para o server.js inicializar
process.env.SICOOB_CERT_PATH = 'certs/mock.pem';
process.env.SICOOB_KEY_PATH = 'certs/mock.key';
process.env.SICOOB_CERT_PASS = 'mock-pass';
process.env.SICOOB_CLIENT_ID = 'mock-client-id';
process.env.PORT = '3099';

describe('Property 1: Bug Condition — Endpoint de imagem inexistente e pixCopiaECola vazio', () => {
  let app;

  beforeAll(() => {
    // Carrega o app após os mocks estarem configurados
    app = require('./server');
  });

  afterAll((done) => {
    // Fecha o servidor se ele expõe o método close
    if (app && typeof app.close === 'function') {
      app.close(done);
    } else {
      done();
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test(
    'POST /gerar-pix com payload válido deve retornar pixCopiaECola não vazio e qrcode começando com data:image/png;base64,',
    async () => {
      /**
       * Simula o cenário do bug:
       * - POST /pix/api/v2/cob retorna { txid: "abc123", pixCopiaECola: "" }
       * - GET /pix/api/v2/cob/abc123/imagem retorna 404
       *
       * O código atual vai:
       * 1. Obter token (mock retorna access_token)
       * 2. Criar cobrança (mock retorna pixCopiaECola vazio)
       * 3. Tentar buscar imagem via endpoint inexistente → 404 → catch → status 500
       *    OU retornar { pixCopiaECola: "", qrcode: undefined }
       *
       * EXPECTED (comportamento correto após fix):
       * - pixCopiaECola não vazio
       * - qrcode começando com "data:image/png;base64,"
       *
       * ACTUAL (comportamento bugado atual):
       * - status 500 OU { pixCopiaECola: "", qrcode: undefined }
       */

      // Mock 1: token OAuth2
      axios.mockResolvedValueOnce({
        data: { access_token: 'mock-token-123' },
      });

      // Mock 2: POST /pix/api/v2/cob — pixCopiaECola vazio (bug causa raiz 2)
      axios.mockResolvedValueOnce({
        data: { txid: 'abc123', pixCopiaECola: '' },
      });

      // Mock 3: GET /pix/api/v2/cob/abc123 (retry) — retorna pixCopiaECola preenchido
      axios.mockResolvedValueOnce({
        data: { txid: 'abc123', pixCopiaECola: '00020126580014br.gov.bcb.pix0136abc123' },
      });

      // Faz a requisição HTTP ao handler via supertest
      const request = require('supertest');
      const response = await request(app)
        .post('/gerar-pix')
        .send({ valor: '150.00', cpf: '123.456.789-00', nome: 'João Silva' })
        .set('Content-Type', 'application/json');

      // Assertions — estas FALHARÃO no código atual (confirmando o bug)
      expect(response.status).toBe(200);
      expect(response.body.pixCopiaECola).toBeTruthy();
      expect(response.body.pixCopiaECola).not.toBe('');
      expect(response.body.qrcode).toBeTruthy();
      expect(response.body.qrcode).toMatch(/^data:image\/png;base64,/);
    }
  );
});


/**
 * Testes de Preservação — Tarefa 2
 *
 * Property 2: Preservation — Comportamento inalterado das rotas e do fluxo de autenticação/criação
 *
 * Estes testes DEVEM PASSAR no código atual (sem fix) — confirmam o baseline a preservar.
 * Após o fix (Tarefa 3), estes mesmos testes devem continuar passando.
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6
 */

describe('Property 2: Preservation — Comportamento inalterado das rotas e fluxo de autenticação/criação', () => {
  let app;
  let request;

  beforeAll(() => {
    app = require('./server');
    request = require('supertest');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ─── Requirement 3.3 ────────────────────────────────────────────────────────
  describe('3.3 — POST /gerar-pix envia devedor, valor, calendario, chave e solicitacaoPagador inalterados', () => {
    test('os campos obrigatórios são enviados corretamente ao POST /pix/api/v2/cob', async () => {
      // Mock: token OAuth2
      axios.mockResolvedValueOnce({
        data: { access_token: 'mock-token-abc' },
      });

      // Mock: POST /pix/api/v2/cob — sucesso com pixCopiaECola preenchido
      axios.mockResolvedValueOnce({
        data: { txid: 'txid-preserve', pixCopiaECola: 'pix-copia-cola-value' },
      });

      await request(app)
        .post('/gerar-pix')
        .send({ valor: '200.00', cpf: '987.654.321-00', nome: 'Maria Souza' })
        .set('Content-Type', 'application/json');

      // A segunda chamada ao axios é o POST /pix/api/v2/cob
      const cobCall = axios.mock.calls[1][0];

      expect(cobCall.method).toBe('post');
      expect(cobCall.url).toBe('https://api.sicoob.com.br/pix/api/v2/cob');

      // devedor: cpf sem máscara e nome sem acentos
      expect(cobCall.data.devedor).toBeDefined();
      expect(cobCall.data.devedor.cpf).toBe('98765432100');
      expect(cobCall.data.devedor.nome).toBe('Maria Souza');

      // valor: original como string com 2 casas decimais
      expect(cobCall.data.valor).toBeDefined();
      expect(cobCall.data.valor.original).toBe('200.00');

      // calendario
      expect(cobCall.data.calendario).toBeDefined();
      expect(cobCall.data.calendario.expiracao).toBe(3600);

      // chave
      expect(cobCall.data.chave).toBe('61092027000146');

      // solicitacaoPagador
      expect(cobCall.data.solicitacaoPagador).toBe('Inscricao Metanoia Radical');
    });

    test('nome com acentos é normalizado antes de enviar ao Sicoob', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
      axios.mockResolvedValueOnce({ data: { txid: 'txid2', pixCopiaECola: 'pix-val' } });

      await request(app)
        .post('/gerar-pix')
        .send({ valor: '50.00', cpf: '111.222.333-44', nome: 'José Ângelo' })
        .set('Content-Type', 'application/json');

      const cobCall = axios.mock.calls[1][0];
      // Acentos removidos
      expect(cobCall.data.devedor.nome).toBe('Jose Angelo');
    });
  });

  // ─── Requirement 3.1 + 3.2 ──────────────────────────────────────────────────
  describe('3.1 / 3.2 — httpsAgent é passado em todas as chamadas axios dentro de /gerar-pix', () => {
    test('todas as chamadas axios em /gerar-pix incluem httpsAgent', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });
      axios.mockResolvedValueOnce({ data: { txid: 'txid3', pixCopiaECola: 'pix-val' } });

      await request(app)
        .post('/gerar-pix')
        .send({ valor: '75.00', cpf: '000.111.222-33', nome: 'Carlos Lima' })
        .set('Content-Type', 'application/json');

      // Todas as chamadas feitas dentro de /gerar-pix devem ter httpsAgent
      for (const [callArgs] of axios.mock.calls) {
        expect(callArgs.httpsAgent).toBeDefined();
      }
    });
  });

  // ─── Requirement 3.4 ────────────────────────────────────────────────────────
  describe('3.4 — Erros retornam status 500 com campo detalhes', () => {
    test('quando o token falha, retorna 500 com campo detalhes', async () => {
      const authError = new Error('Auth failed');
      authError.response = { data: { error: 'unauthorized' } };
      axios.mockRejectedValueOnce(authError);

      const response = await request(app)
        .post('/gerar-pix')
        .send({ valor: '100.00', cpf: '123.456.789-00', nome: 'Teste Erro' })
        .set('Content-Type', 'application/json');

      expect(response.status).toBe(500);
      expect(response.body).toHaveProperty('detalhes');
    });

    test('quando a criação da cobrança falha, retorna 500 com campo detalhes', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });

      const cobError = new Error('Cobrança failed');
      cobError.response = { data: { mensagem: 'Dados inválidos' } };
      axios.mockRejectedValueOnce(cobError);

      const response = await request(app)
        .post('/gerar-pix')
        .send({ valor: '100.00', cpf: '123.456.789-00', nome: 'Teste Erro 2' })
        .set('Content-Type', 'application/json');

      expect(response.status).toBe(500);
      expect(response.body).toHaveProperty('detalhes');
    });
  });

  // ─── Requirement 3.5 ────────────────────────────────────────────────────────
  describe('3.5 — GET /token continua funcionando independentemente', () => {
    test('GET /token retorna o token OAuth2 corretamente', async () => {
      axios.mockResolvedValueOnce({
        data: { access_token: 'token-independente', token_type: 'Bearer', expires_in: 300 },
      });

      const response = await request(app).get('/token');

      expect(response.status).toBe(200);
      expect(response.body.access_token).toBe('token-independente');
      expect(response.body.token_type).toBe('Bearer');
    });

    test('GET /token com erro retorna 500 com campo detalhes', async () => {
      const tokenError = new Error('Token service unavailable');
      axios.mockRejectedValueOnce(tokenError);

      const response = await request(app).get('/token');

      expect(response.status).toBe(500);
      expect(response.body).toHaveProperty('detalhes');
    });

    test('GET /token chama o endpoint correto do Sicoob com httpsAgent', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok' } });

      await request(app).get('/token');

      const tokenCall = axios.mock.calls[0][0];
      expect(tokenCall.url).toBe(
        'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token'
      );
      expect(tokenCall.httpsAgent).toBeDefined();
    });
  });

  // ─── Requirement 3.6 ────────────────────────────────────────────────────────
  describe('3.6 — POST /gerar-boleto continua funcionando independentemente', () => {
    const boletoPayload = {
      valor: '300.00',
      cpf: '111.222.333-44',
      nome: 'Ana Paula',
      endereco: 'Rua das Flores, 123',
      cidade: 'São Paulo',
      cep: '01310-100',
      uf: 'SP',
    };

    test('POST /gerar-boleto retorna os dados do boleto corretamente', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok-boleto' } });
      axios.mockResolvedValueOnce({
        data: { numeroNossoNumero: 999, linhaDigitavel: '12345.67890' },
      });

      const response = await request(app)
        .post('/gerar-boleto')
        .send(boletoPayload)
        .set('Content-Type', 'application/json');

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
    });

    test('POST /gerar-boleto com erro retorna 500 com campo detalhes', async () => {
      const boletoError = new Error('Boleto service error');
      boletoError.response = { data: { mensagem: 'Contrato inválido' } };
      axios.mockResolvedValueOnce({ data: { access_token: 'tok-boleto' } });
      axios.mockRejectedValueOnce(boletoError);

      const response = await request(app)
        .post('/gerar-boleto')
        .send(boletoPayload)
        .set('Content-Type', 'application/json');

      expect(response.status).toBe(500);
      expect(response.body).toHaveProperty('detalhes');
    });

    test('POST /gerar-boleto usa httpsAgent em todas as chamadas axios', async () => {
      axios.mockResolvedValueOnce({ data: { access_token: 'tok-boleto' } });
      axios.mockResolvedValueOnce({ data: { resultado: 'ok' } });

      await request(app)
        .post('/gerar-boleto')
        .send(boletoPayload)
        .set('Content-Type', 'application/json');

      for (const [callArgs] of axios.mock.calls) {
        expect(callArgs.httpsAgent).toBeDefined();
      }
    });
  });
});
