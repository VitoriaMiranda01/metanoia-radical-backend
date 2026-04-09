# Implementation Plan

- [x] 1. Escrever teste de exploração da condição de bug
  - **Property 1: Bug Condition** - Endpoint de imagem inexistente e pixCopiaECola vazio
  - **CRITICAL**: Este teste DEVE FALHAR no código atual — a falha confirma que o bug existe
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: Este teste codifica o comportamento esperado — ele validará o fix quando passar após a implementação
  - **GOAL**: Expor contraexemplos que demonstram o bug
  - **Scoped PBT Approach**: Escopo determinístico — qualquer chamada a `POST /gerar-pix` com payload válido reproduz o bug
  - Mockar `axios` para simular resposta do Sicoob: `POST /pix/api/v2/cob` retorna `{ txid: "abc123", pixCopiaECola: "" }` e `GET /pix/api/v2/cob/abc123/imagem` retorna 404
  - Chamar o handler da rota `POST /gerar-pix` com `{ valor: "150.00", cpf: "123.456.789-00", nome: "João Silva" }`
  - Assertar que a resposta contém `pixCopiaECola` não vazio e `qrcode` começando com `data:image/png;base64,`
  - Rodar no código ATUAL (sem fix)
  - **EXPECTED OUTCOME**: Teste FALHA — confirma que o bug existe
  - Documentar contraexemplos encontrados (ex: `qrcode: undefined`, `pixCopiaECola: undefined` ou status 500)
  - Marcar tarefa como completa quando o teste estiver escrito, executado e a falha documentada
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. Escrever testes de preservação (ANTES de implementar o fix)
  - **Property 2: Preservation** - Comportamento inalterado das rotas e do fluxo de autenticação/criação
  - **IMPORTANT**: Seguir metodologia observation-first
  - Observar no código ATUAL: `GET /token` retorna o token OAuth2 corretamente
  - Observar no código ATUAL: `POST /gerar-boleto` processa e retorna dados do boleto corretamente
  - Observar no código ATUAL: o handler de `/gerar-pix` chama `POST /pix/api/v2/cob` com `devedor`, `valor`, `calendario`, `chave` e `solicitacaoPagador` inalterados
  - Observar no código ATUAL: `httpsAgent` é passado em todas as chamadas axios
  - Escrever testes property-based que assertam: para qualquer payload válido de `/gerar-pix`, os parâmetros enviados ao `POST /pix/api/v2/cob` são sempre os mesmos (devedor, valor, calendario, chave, solicitacaoPagador)
  - Escrever testes que verificam que erros retornam status 500 com campo `detalhes`
  - Rodar testes no código ATUAL (sem fix)
  - **EXPECTED OUTCOME**: Testes PASSAM — confirma comportamento baseline a preservar
  - Marcar tarefa como completa quando os testes estiverem escritos, executados e passando no código sem fix
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [x] 3. Fix para rota POST /gerar-pix — endpoint de imagem inexistente e pixCopiaECola vazio

  - [x] 3.1 Implementar o fix no handler da rota `POST /gerar-pix` em `server.js`
    - Remover completamente o bloco que chama `GET /pix/api/v2/cob/{txid}/imagem` (passo 3 atual)
    - Após criar a cobrança, ler `cobranca.data.pixCopiaECola`
    - Se `pixCopiaECola` estiver vazio ou undefined, fazer `GET /pix/api/v2/cob/{txid}` com `token` e `httpsAgent` para obter o valor atualizado
    - Gerar a imagem do QR Code localmente com `await QRCode.toDataURL(pixCopiaECola)` (lib já importada)
    - Retornar `res.json({ pixCopiaECola, qrcode })`
    - _Bug_Condition: isBugCondition(X) = true para toda chamada a POST /gerar-pix_
    - _Expected_Behavior: result.pixCopiaECola != "" AND result.qrcode starts with "data:image/png;base64,"_
    - _Preservation: passos 1 (token OAuth2) e 2 (POST /pix/api/v2/cob) permanecem idênticos; httpsAgent mantido em todas as chamadas; tratamento de erros com status 500 e campo detalhes preservado_
    - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4_

  - [x] 3.2 Verificar que o teste de exploração da condição de bug agora passa
    - **Property 1: Expected Behavior** - Resposta com pixCopiaECola e qrcode preenchidos
    - **IMPORTANT**: Re-executar o MESMO teste da tarefa 1 — NÃO escrever um novo teste
    - O teste da tarefa 1 codifica o comportamento esperado
    - Quando este teste passar, confirma que o comportamento esperado está satisfeito
    - Rodar o teste de exploração do passo 1
    - **EXPECTED OUTCOME**: Teste PASSA — confirma que o bug foi corrigido
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 3.3 Verificar que os testes de preservação ainda passam
    - **Property 2: Preservation** - Comportamento das rotas não afetadas
    - **IMPORTANT**: Re-executar os MESMOS testes da tarefa 2 — NÃO escrever novos testes
    - Rodar os testes de preservação do passo 2
    - **EXPECTED OUTCOME**: Testes PASSAM — confirma ausência de regressões
    - Confirmar que todas as rotas e comportamentos preservados continuam funcionando após o fix

- [x] 4. Checkpoint — Garantir que todos os testes passam
  - Rodar toda a suíte de testes
  - Confirmar que o teste de exploração (Property 1) passa
  - Confirmar que os testes de preservação (Property 2) passam
  - Confirmar que nenhuma outra rota foi afetada
  - Perguntar ao usuário se houver dúvidas
