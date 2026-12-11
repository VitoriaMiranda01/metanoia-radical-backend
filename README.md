# metanoia-backend

Serviço no Cloud Run que gera a cobrança Pix das inscrições. A Edge Function
`sicoob-pix-create` calcula o valor e chama `POST /gerar-pix`; este serviço
conversa com o banco (mTLS) e devolve `{ pixCopiaECola, qrcode, txid }`.

## Estrutura

| Arquivo | Responsabilidade |
| --- | --- |
| `server.js` | Rotas, segredo compartilhado, QR Code, tratamento de erro |
| `providers/index.js` | Escolhe o banco pela variável `PIX_PROVEDOR` |
| `providers/sicoob.js` | Sicoob (comportamento atual de produção) |
| `providers/sicredi.js` | Sicredi (token reaproveitado, mTLS com cadeia Sicredi) |
| `lib/config.js` | Leitura de certificados e variáveis |
| `scripts/webhook-sicredi.js` | Cadastra e consulta o webhook no Sicredi (uso manual) |

## Variáveis de ambiente

Guardar os valores sensíveis no **Secret Manager** e ligá-los ao serviço com
`--set-secrets`. Nunca versionar credenciais neste repositório (ele é público).

| Variável | Uso |
| --- | --- |
| `PIX_PROVEDOR` | `sicoob` (padrão) ou `sicredi` |
| `BACKEND_SHARED_SECRET` | Se definido, exige o cabeçalho `x-metanoia-secret` igual. Mesmo valor do secret `PIX_BACKEND_SECRET` da Edge Function |
| `PIX_EXPIRACAO_SEGUNDOS` | Validade do QR Code pedida ao banco (padrão 1800 = 30 min, decisão do cliente) |
| `SICOOB_CLIENT_ID`, `SICOOB_CERT_CONTENT`, `SICOOB_KEY_CONTENT`, `SICOOB_CERT_PASS` | Sicoob (base64 em `_CONTENT`, ou `_PATH` para arquivo local) |
| `SICOOB_CHAVE_PIX` | Opcional; padrão é a chave CNPJ atual |
| `SICREDI_CLIENT_ID`, `SICREDI_CLIENT_SECRET` | Credencial gerada no Portal do Desenvolvedor (produção) ou no Internet Banking (homologação) |
| `SICREDI_CERT_CONTENT`, `SICREDI_KEY_CONTENT`, `SICREDI_CA_CONTENT` | Certificado `.CER`, chave privada `.KEY` e cadeia Sicredi, em PEM, codificados em base64 |
| `SICREDI_KEY_PASS` | Só se a chave privada tiver senha (preferir a chave sem senha) |
| `SICREDI_CHAVE_PIX` | Chave Pix cadastrada na conta Sicredi |
| `SICREDI_BASE_URL` | Padrão `https://api-pix.sicredi.com.br`; homologação `https://api-pix-h.sicredi.com.br` |
| `SICREDI_API_PATH` | Padrão `/api/v2`; confirmar na coleção do Postman do Sicredi |
| `SICREDI_ESCOPOS` | Padrão `cob.read cob.write pix.read` |

## Ordem para ligar o segredo compartilhado sem derrubar pagamentos

1. Criar o secret `PIX_BACKEND_SECRET` na Edge Function e publicá-la (ela passa a enviar o cabeçalho).
2. Definir `BACKEND_SHARED_SECRET` com o mesmo valor no Cloud Run.
3. Gerar um Pix de teste no site.

## Virada para o Sicredi

1. Preencher as variáveis `SICREDI_*` (homologação primeiro).
2. Cadastrar o webhook: `node scripts/webhook-sicredi.js cadastrar <url>` e conferir com `consultar`.
3. Trocar `PIX_PROVEDOR=sicredi`. Para voltar, `PIX_PROVEDOR=sicoob`.

## Testes

```
npm test
```
