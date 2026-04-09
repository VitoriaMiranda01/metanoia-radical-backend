# Sicoob PIX QR Code Fix — Bugfix Design

## Overview

A rota `POST /gerar-pix` em `server.js` retorna `{ pixCopiaECola: undefined, qrcode: undefined }` devido a duas falhas encadeadas:

1. O endpoint `GET /pix/api/v2/cob/{txid}/imagem` não existe na API do Sicoob — a chamada falha silenciosamente (ou lança exceção capturada de forma genérica), deixando `qrcode` vazio.
2. O campo `pixCopiaECola` pode vir vazio na resposta imediata do `POST /pix/api/v2/cob`, pois o Sicoob o preenche de forma assíncrona.

A correção remove a chamada ao endpoint inexistente, adiciona uma consulta de retry ao `GET /pix/api/v2/cob/{txid}` quando `pixCopiaECola` vier vazio, e gera a imagem do QR Code localmente com a lib `qrcode` já instalada.

## Glossary

- **Bug_Condition (C)**: Condição que dispara o bug — qualquer chamada à rota `POST /gerar-pix`, pois o endpoint de imagem não existe e `pixCopiaECola` pode vir vazio.
- **Property (P)**: Comportamento correto esperado — a resposta deve conter `pixCopiaECola` (string não vazia) e `qrcode` (base64 não vazio).
- **Preservation**: Comportamentos existentes que não devem ser alterados — autenticação mTLS, obtenção de token OAuth2, criação da cobrança, tratamento de erros, rotas `/token` e `/gerar-boleto`.
- **gerarPix (F)**: Função atual (bugada) que trata a rota `POST /gerar-pix` em `server.js`.
- **gerarPix' (F')**: Função corrigida após o fix.
- **txid**: Identificador único da cobrança PIX retornado pelo Sicoob no `POST /pix/api/v2/cob`.
- **pixCopiaECola**: String no formato EMV/BR Code usada para gerar o QR Code e para pagamento via copia e cola.
- **httpsAgent**: Instância de `https.Agent` configurada com certificado mTLS, reutilizada em todas as chamadas à API do Sicoob.

## Bug Details

### Bug Condition

O bug se manifesta em toda chamada à rota `POST /gerar-pix`. O handler atual tenta buscar a imagem via um endpoint inexistente e lê `pixCopiaECola` diretamente da resposta de criação sem verificar se o campo está preenchido.

**Formal Specification:**
```
FUNCTION isBugCondition(X)
  INPUT: X of type PixRequest { valor, cpf, nome }
  OUTPUT: boolean

  // O bug ocorre em toda chamada à rota, pois:
  // (a) o endpoint /cob/{txid}/imagem não existe
  // (b) pixCopiaECola pode vir vazio na resposta imediata
  RETURN true
END FUNCTION
```

### Examples

- `POST /gerar-pix` com `{ valor: "150.00", cpf: "123.456.789-00", nome: "João Silva" }` → retorna `{ pixCopiaECola: undefined, qrcode: undefined }` (comportamento atual bugado)
- `POST /gerar-pix` com qualquer payload válido → a chamada a `/cob/{txid}/imagem` lança erro 404 ou similar, que é capturado pelo `catch` e retorna status 500 com detalhes do erro
- `POST /gerar-pix` onde o Sicoob retorna `pixCopiaECola: ""` na criação → sem retry, o campo fica vazio e o QR Code não pode ser gerado
- `POST /gerar-pix` onde o Sicoob retorna `pixCopiaECola` preenchido na criação → mesmo assim o `qrcode` fica vazio pois depende do endpoint inexistente

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Autenticação mTLS via `httpsAgent` com certificado configurado nas variáveis de ambiente deve continuar funcionando em todas as chamadas à API do Sicoob
- Obtenção de token OAuth2 via `client_credentials` antes de criar a cobrança deve continuar igual
- Envio dos dados de `devedor`, `valor`, `calendario`, `chave` e `solicitacaoPagador` para `POST /pix/api/v2/cob` deve continuar sem alterações
- Tratamento de erros com status 500 e campo `detalhes` deve continuar funcionando
- Rota `GET /token` não deve ser afetada
- Rota `POST /gerar-boleto` não deve ser afetada

**Scope:**
Apenas o bloco após a criação da cobrança (passo 3 em diante) será alterado. Os passos 1 (obter token) e 2 (criar cobrança) permanecem idênticos.

## Hypothesized Root Cause

1. **Endpoint inexistente**: O código chama `GET /pix/api/v2/cob/{txid}/imagem`, que não faz parte da API PIX do Sicoob (documentação oficial não lista esse endpoint). A chamada retorna 404 ou similar, lançando exceção que interrompe o fluxo antes de montar a resposta.

2. **Leitura prematura de `pixCopiaECola`**: O campo `pixCopiaECola` é preenchido pelo Sicoob de forma assíncrona após a criação da cobrança. Lê-lo diretamente da resposta do `POST /cob` pode retornar string vazia ou `undefined`.

3. **Ausência de geração local do QR Code**: O código depende de um endpoint externo para obter a imagem, mas a lib `qrcode` já está instalada no projeto e pode gerar a imagem localmente a partir do `pixCopiaECola`.

4. **Falha silenciosa no catch**: O bloco `catch` captura o erro do endpoint inexistente e retorna 500, mas o log pode não deixar claro qual das chamadas falhou, dificultando o diagnóstico.

## Correctness Properties

Property 1: Bug Condition — Resposta com pixCopiaECola e qrcode preenchidos

_For any_ requisição `POST /gerar-pix` com `valor`, `cpf` e `nome` válidos (isBugCondition retorna true para toda chamada), a função corrigida `gerarPix'` SHALL retornar status 200 com `pixCopiaECola` sendo uma string não vazia e `qrcode` sendo uma string base64 não vazia representando a imagem do QR Code.

**Validates: Requirements 2.1, 2.2, 2.3**

Property 2: Preservation — Comportamento das rotas não afetadas

_For any_ chamada às rotas `GET /token` e `POST /gerar-boleto` (isBugCondition retorna false para essas rotas), a função corrigida SHALL produzir exatamente o mesmo resultado que a função original, preservando toda a funcionalidade existente dessas rotas.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

## Fix Implementation

### Changes Required

**File**: `server.js`

**Function**: handler da rota `POST /gerar-pix`

**Specific Changes**:

1. **Remover chamada ao endpoint inexistente**: Deletar completamente o bloco que chama `GET /pix/api/v2/cob/{txid}/imagem` (passo 3 atual).

2. **Adicionar leitura de `pixCopiaECola` com retry**: Após criar a cobrança, verificar se `cobranca.data.pixCopiaECola` está preenchido. Se não estiver, fazer uma nova chamada `GET /pix/api/v2/cob/{txid}` para buscar o valor atualizado.

3. **Gerar QR Code localmente**: Usar `QRCode.toDataURL(pixCopiaECola)` (já importado no topo do arquivo) para gerar a imagem base64 a partir do `pixCopiaECola` obtido.

4. **Montar resposta correta**: Retornar `{ pixCopiaECola, qrcode }` com os valores reais.

**Pseudocode do novo passo 3:**
```
// 3. Obter pixCopiaECola (com retry se vier vazio)
txid ← cobranca.data.txid
pixCopiaECola ← cobranca.data.pixCopiaECola

IF pixCopiaECola IS empty OR undefined THEN
  cobConsulta ← GET /pix/api/v2/cob/{txid} (com token e httpsAgent)
  pixCopiaECola ← cobConsulta.data.pixCopiaECola
END IF

// 4. Gerar QR Code localmente
qrcode ← await QRCode.toDataURL(pixCopiaECola)

// 5. Retornar resposta
res.json({ pixCopiaECola, qrcode })
```

**Código concreto a substituir** (bloco do passo 3 atual):
```javascript
// REMOVER:
const txid = cobranca.data.txid;
const imagemResponse = await axios({
    method: 'get',
    url: `https://api.sicoob.com.br/pix/api/v2/cob/${txid}/imagem`,
    headers: { 
        'Authorization': `Bearer ${token}`,
        'User-Agent': 'MetanoiaRadical-App/1.0'
    },
    httpsAgent: httpsAgent
});

res.json({
    pixCopiaECola: cobranca.data.pixCopiaECola,
    qrcode: imagemResponse.data.imagemBase64 
});
```

**Substituir por:**
```javascript
// 3. Obter pixCopiaECola (com retry se vier vazio)
const txid = cobranca.data.txid;
let pixCopiaECola = cobranca.data.pixCopiaECola;

if (!pixCopiaECola) {
    const cobConsulta = await axios({
        method: 'get',
        url: `https://api.sicoob.com.br/pix/api/v2/cob/${txid}`,
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
            'User-Agent': 'MetanoiaRadical-App/1.0'
        },
        httpsAgent: httpsAgent
    });
    pixCopiaECola = cobConsulta.data.pixCopiaECola;
}

// 4. Gerar QR Code localmente
const qrcode = await QRCode.toDataURL(pixCopiaECola);

res.json({ pixCopiaECola, qrcode });
```

## Testing Strategy

### Validation Approach

A estratégia segue duas fases: primeiro, confirmar o bug no código atual (exploração); depois, verificar que o fix corrige o comportamento e não quebra nada existente.

### Exploratory Bug Condition Checking

**Goal**: Demonstrar o bug ANTES do fix. Confirmar ou refutar a análise de causa raiz.

**Test Plan**: Fazer chamadas reais (ou mockar o axios) à rota `POST /gerar-pix` e observar que a resposta retorna `pixCopiaECola: undefined` e `qrcode: undefined`, ou que o servidor retorna 500 por causa do endpoint inexistente.

**Test Cases**:
1. **Chamada real ao endpoint**: Chamar `POST /gerar-pix` com dados válidos no código atual e observar a resposta — esperado: 500 ou `{ pixCopiaECola: undefined, qrcode: undefined }` (falha no código atual)
2. **Mock do axios para `/cob`**: Mockar o `POST /pix/api/v2/cob` retornando `pixCopiaECola: ""` e verificar que o código atual não faz retry (falha no código atual)
3. **Mock do axios para `/cob/{txid}/imagem`**: Mockar retornando 404 e verificar que o catch captura e retorna 500 (confirma causa raiz 1)
4. **Mock com `pixCopiaECola` vazio**: Mockar `POST /cob` retornando `pixCopiaECola: undefined` e verificar ausência de retry (confirma causa raiz 2)

**Expected Counterexamples**:
- `qrcode` é `undefined` porque `imagemResponse.data.imagemBase64` não existe
- `pixCopiaECola` é `undefined` ou `""` porque foi lido diretamente da resposta de criação sem retry

### Fix Checking

**Goal**: Verificar que para toda entrada onde isBugCondition é true, a função corrigida produz o comportamento esperado.

**Pseudocode:**
```
FOR ALL X WHERE isBugCondition(X) DO
  result ← gerarPix'(X)
  ASSERT result.pixCopiaECola != undefined
    AND result.pixCopiaECola != ""
    AND result.qrcode != undefined
    AND result.qrcode STARTS WITH "data:image/png;base64,"
END FOR
```

### Preservation Checking

**Goal**: Verificar que rotas não afetadas continuam funcionando exatamente como antes.

**Pseudocode:**
```
FOR ALL X WHERE NOT isBugCondition(X) DO
  // X representa chamadas a /token e /gerar-boleto
  ASSERT gerarPix_original(X) = gerarPix'(X)
END FOR
```

**Testing Approach**: Testes unitários com mock do axios são suficientes aqui, pois o escopo de preservação é bem delimitado (rotas independentes e bloco de autenticação/criação inalterado).

**Test Cases**:
1. **Preservação do token OAuth2**: Verificar que o `POST` ao endpoint de autenticação ainda é chamado com os mesmos parâmetros após o fix
2. **Preservação da criação da cobrança**: Verificar que o `POST /pix/api/v2/cob` ainda recebe `devedor`, `valor`, `calendario`, `chave` e `solicitacaoPagador` inalterados
3. **Preservação do mTLS**: Verificar que `httpsAgent` ainda é passado em todas as chamadas axios após o fix
4. **Preservação do tratamento de erros**: Verificar que erros ainda retornam status 500 com campo `detalhes`

### Unit Tests

- Testar que quando `pixCopiaECola` vem preenchido na criação, o retry NÃO é feito (evitar chamada desnecessária)
- Testar que quando `pixCopiaECola` vem vazio, o retry É feito via `GET /pix/api/v2/cob/{txid}`
- Testar que `QRCode.toDataURL` é chamado com o `pixCopiaECola` correto
- Testar que a resposta final contém `pixCopiaECola` e `qrcode` com valores não vazios
- Testar edge case: retry também retorna `pixCopiaECola` vazio → deve retornar erro 500

### Property-Based Tests

- Gerar strings aleatórias de `pixCopiaECola` válidas e verificar que `QRCode.toDataURL` sempre retorna uma string base64 não vazia começando com `data:image/png;base64,`
- Gerar payloads aleatórios de `PixRequest` e verificar que a resposta sempre contém os dois campos preenchidos (quando o mock do Sicoob retorna dados válidos)
- Verificar que para qualquer resposta do Sicoob onde `pixCopiaECola` está presente, o retry nunca é disparado

### Integration Tests

- Testar o fluxo completo com mocks do axios: autenticação → criação → (retry se necessário) → geração local do QR Code → resposta
- Testar que a rota `GET /token` continua retornando o token corretamente após o fix
- Testar que a rota `POST /gerar-boleto` não é afetada pelo fix
