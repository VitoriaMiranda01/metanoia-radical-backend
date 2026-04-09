# Bugfix Requirements Document

## Introduction

A rota `POST /gerar-pix` retorna status 200 com um JSON vazio — sem os campos `pixCopiaECola` e `qrcode`. O problema tem duas causas raiz:

1. O endpoint `GET /pix/api/v2/cob/{txid}/imagem` não existe (ou retorna formato incompatível) na API do Sicoob, fazendo a requisição falhar silenciosamente e retornar campos `undefined`.
2. O campo `pixCopiaECola` pode vir vazio na resposta imediata da criação da cobrança, pois o Sicoob processa esse campo de forma assíncrona.

O impacto é direto: nenhum QR Code ou código Copia e Cola é entregue ao usuário final, tornando o pagamento via PIX impossível.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a rota `POST /gerar-pix` é chamada com `valor`, `cpf` e `nome` válidos THEN o servidor retorna status 200 com o JSON `{ pixCopiaECola: undefined, qrcode: undefined }`

1.2 WHEN a cobrança PIX é criada com sucesso e o sistema tenta buscar a imagem via `GET /pix/api/v2/cob/{txid}/imagem` THEN a requisição falha (endpoint inexistente ou formato inválido) e o campo `qrcode` fica vazio

1.3 WHEN a cobrança PIX é criada e o campo `pixCopiaECola` é lido imediatamente da resposta da criação THEN o campo pode vir vazio ou `undefined` devido ao processamento assíncrono da API do Sicoob

### Expected Behavior (Correct)

2.1 WHEN a rota `POST /gerar-pix` é chamada com `valor`, `cpf` e `nome` válidos THEN o servidor SHALL retornar status 200 com o JSON contendo `pixCopiaECola` (string não vazia) e `qrcode` (imagem base64 não vazia)

2.2 WHEN a cobrança PIX é criada com sucesso e o `pixCopiaECola` não está disponível na resposta imediata THEN o sistema SHALL consultar novamente o endpoint `GET /pix/api/v2/cob/{txid}` para obter o `pixCopiaECola` atualizado

2.3 WHEN o `pixCopiaECola` está disponível (seja na criação ou após nova consulta) THEN o sistema SHALL gerar a imagem do QR Code localmente usando a biblioteca `qrcode` já instalada no projeto, retornando-a como string base64

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a rota `POST /gerar-pix` é chamada THEN o sistema SHALL CONTINUE TO autenticar via mTLS com o certificado configurado nas variáveis de ambiente antes de qualquer chamada à API do Sicoob

3.2 WHEN a rota `POST /gerar-pix` é chamada THEN o sistema SHALL CONTINUE TO obter um token OAuth2 via `client_credentials` antes de criar a cobrança

3.3 WHEN a cobrança PIX é criada THEN o sistema SHALL CONTINUE TO enviar os dados de `devedor`, `valor`, `calendario`, `chave` e `solicitacaoPagador` para o endpoint `POST /pix/api/v2/cob`

3.4 WHEN ocorre qualquer erro durante o processo THEN o sistema SHALL CONTINUE TO retornar status 500 com detalhes do erro no campo `detalhes`

3.5 WHEN a rota `GET /token` é chamada THEN o sistema SHALL CONTINUE TO funcionar de forma independente, sem ser afetada por esta correção

3.6 WHEN a rota `POST /gerar-boleto` é chamada THEN o sistema SHALL CONTINUE TO funcionar sem alterações

---

## Bug Condition

**Bug Condition Function:**

```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type PixRequest { valor, cpf, nome }
  OUTPUT: boolean

  // O bug ocorre sempre que a rota /gerar-pix é chamada,
  // pois o endpoint de imagem não existe e pixCopiaECola pode vir vazio
  RETURN true
END FUNCTION
```

**Property: Fix Checking**

```pascal
FOR ALL X WHERE isBugCondition(X) DO
  result ← gerarPix'(X)
  ASSERT result.pixCopiaECola != undefined
    AND result.pixCopiaECola != ""
    AND result.qrcode != undefined
    AND result.qrcode != ""
END FOR
```

**Property: Preservation Checking**

```pascal
FOR ALL X WHERE NOT isBugCondition(X) DO
  // Rotas não afetadas (/token, /gerar-boleto)
  ASSERT F(X) = F'(X)
END FOR
```
