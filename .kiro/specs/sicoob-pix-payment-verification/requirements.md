# Documento de Requisitos

## Introdução

Esta feature implementa a verificação e conciliação automática de pagamentos via Pix recebidos pela conta Sicoob do evento Metanoia Radical. O sistema deve consultar a API do Sicoob para identificar cobranças Pix que já foram liquidadas e realizar a baixa automática (ou viabilizar a baixa manual) nas inscrições correspondentes no banco de dados Supabase.

O fluxo atual já gera cobranças Pix via a rota `POST /gerar-pix` no servidor Express (`server.js` em `metanoia-radical-serra`), que usa mTLS para se autenticar na API do Sicoob. A lacuna identificada é que não existe um mecanismo de reconciliação que detecte pagamentos confirmados e atualize `status_pagamento` nas tabelas `acampantes` e `equipantes` automaticamente.

A implementação deve ser feita inteiramente no servidor Express (`metanoia-radical-serra`), adicionando novas rotas ao `server.js` e atualizando o banco de dados Supabase via sua REST API ou client JS.

## Glossário

- **Sistema**: O servidor Express Node.js em `metanoia-radical-serra`, responsável pela comunicação com a API do Sicoob.
- **API_Sicoob**: A API REST do Sicoob (PIX v2) utilizada para consulta de status de cobranças Pix via mTLS.
- **Conciliador**: A lógica de reconciliação implementada no servidor Express que varre cobranças pendentes e verifica o status no Sicoob.
- **Supabase**: O banco de dados e backend-as-a-service utilizado para persistência das inscrições e cobranças.
- **Tabela_PIX**: A tabela `pix_sicoob` no Supabase que armazena os registros de cobranças Pix geradas.
- **Tabela_Inscricao**: As tabelas `acampantes` e `equipantes` no Supabase que registram os inscritos.
- **Tabela_PaymentInfo**: A tabela `payment_info` no Supabase que registra o histórico de pagamentos.
- **Status_Pendente**: Valor `pendente` no campo `status` da Tabela_PIX, indicando que a cobrança ainda não foi liquidada.
- **Status_Pago**: Valor `pago` no campo `status` da Tabela_PIX, indicando que o pagamento foi confirmado pelo Sicoob.
- **Status_Expirado**: Valor `expirado` no campo `status` da Tabela_PIX, indicando que a cobrança venceu sem pagamento.
- **Organizador**: Usuário com papel `organizador` no sistema, com acesso ao painel administrativo.
- **Painel_Pagamentos_PIX**: Página administrativa no frontend que exibe o status das cobranças Pix e permite ações manuais.

---

## Requisitos

### Requisito 1: Verificação Automática Periódica de Pagamentos Pix

**User Story:** Como organizador, quero que o sistema verifique automaticamente os pagamentos Pix pendentes no Sicoob, para que as inscrições sejam confirmadas sem intervenção manual a cada pagamento.

#### Critérios de Aceitação

1. WHEN a rota `POST /verificar-pix` é invocada, THE Conciliador SHALL consultar no máximo 100 registros da Tabela_PIX no Supabase com `status = 'pendente'` e `expires_at` não nulo e posterior ao timestamp atual, ordenados por `created_at` ascendente.
2. WHEN o Conciliador consulta um registro da Tabela_PIX, THE Conciliador SHALL invocar a API_Sicoob (`GET /pix/api/v2/cob/{txid}`) para verificar o status atual da cobrança usando o campo `sicoob_id`, aguardando resposta por no máximo 10 segundos.
3. WHEN a API_Sicoob retorna status de pagamento confirmado (`status = 'CONCLUIDA'`) para uma cobrança, THE Conciliador SHALL atualizar o campo `status` do registro correspondente na Tabela_PIX para `'pago'`.
4. WHEN o Conciliador confirma um pagamento na Tabela_PIX, THE Conciliador SHALL atualizar o campo `status_pagamento` do registro correspondente na Tabela_Inscricao para `'confirmado'` e registrar `data_pagamento` com o timestamp atual em UTC.
5. WHEN a API_Sicoob retorna status de cobrança cancelada ou expirada (`status = 'REMOVIDA_PELO_USUARIO_RECEBEDOR'` ou `'REMOVIDA_PELO_PSP'`) para uma cobrança com `status = 'pendente'`, THE Conciliador SHALL atualizar o campo `status` do registro correspondente na Tabela_PIX para `'cancelado'`.
6. WHEN a API_Sicoob retorna erro de autenticação (HTTP 401), THE Conciliador SHALL renovar o token de acesso via `POST https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token` e retentar a consulta uma única vez.
7. IF a renovação do token de acesso falhar, THEN THE Conciliador SHALL registrar no log o ID do ciclo, o `sicoob_id` da cobrança e a descrição do erro, e encerrar o ciclo de verificação sem atualizar registros.
8. IF a API_Sicoob retornar erro não relacionado a autenticação para uma cobrança individual (ex: HTTP 4xx ou 5xx exceto 401), THEN THE Conciliador SHALL registrar no log o `sicoob_id`, o código HTTP e a descrição do erro, incrementar o contador de erros do ciclo e prosseguir para a próxima cobrança sem interromper o ciclo.
9. WHEN a rota `POST /verificar-pix` conclui um ciclo de verificação, THE Conciliador SHALL retornar um JSON com o número de cobranças verificadas, confirmadas, canceladas e com erro.

---

### Requisito 2: Expiração Automática de Cobranças Vencidas

**User Story:** Como organizador, quero que cobranças Pix vencidas sejam marcadas como expiradas automaticamente, para que os relatórios de inadimplência sejam precisos.

#### Critérios de Aceitação

1. WHEN o Conciliador processa um registro da Tabela_PIX com `expires_at` não nulo e anterior ao timestamp atual em UTC e `status = 'pendente'`, THE Conciliador SHALL atualizar o campo `status` desse registro na Tabela_PIX para `'expirado'` sem consultar a API_Sicoob.
2. IF o Conciliador marca uma cobrança como `'expirado'` e o campo `status_pagamento` do registro correspondente na Tabela_Inscricao for `'aguardando_pix'`, THEN THE Conciliador SHALL atualizar `status_pagamento` para `'pendente'`.
3. THE Conciliador SHALL processar cobranças expiradas no mesmo ciclo de verificação das cobranças pendentes, sem rota separada.
4. IF o Conciliador falhar ao atualizar `status_pagamento` na Tabela_Inscricao após marcar uma cobrança como `'expirado'`, THEN THE Conciliador SHALL registrar no log o `sicoob_id`, o erro e prosseguir para a próxima cobrança sem reverter o status da Tabela_PIX.

---

### Requisito 3: Verificação Individual de Cobrança

**User Story:** Como organizador, quero poder verificar o status de uma cobrança Pix específica manualmente pelo painel administrativo, para reconciliar pagamentos imediatamente após receber uma confirmação informal de um inscrito.

#### Critérios de Aceitação

1. WHEN a rota `POST /verificar-pix/:txid` é invocada com um `txid` válido, THE Sistema SHALL consultar a API_Sicoob para aquela cobrança específica e atualizar o status na Tabela_PIX e na Tabela_Inscricao conforme o resultado.
2. WHEN a rota `POST /verificar-pix/:txid` conclui, THE Sistema SHALL retornar um JSON com o status atualizado da cobrança.
3. IF o `txid` informado não existir na Tabela_PIX, THEN THE Sistema SHALL retornar HTTP 404 com mensagem de erro descritiva.
4. IF a rota `POST /verificar-pix/:txid` não receber resposta da API_Sicoob dentro de 10 segundos, THEN THE Sistema SHALL retornar HTTP 504 com mensagem informando timeout.

---

### Requisito 4: Baixa Manual de Pagamento pelo Organizador

**User Story:** Como organizador, quero poder confirmar manualmente o pagamento de uma inscrição específica pelo painel administrativo, para cobrir casos onde o pagamento foi feito por fora do sistema (ex: Pix avulso sem cobrança cadastrada).

#### Critérios de Aceitação

1. WHEN a rota `POST /confirmar-pagamento-manual` é invocada com `inscription_id`, `inscription_type` (`acampante` ou `equipante`) e `organizador_id` válidos, THE Sistema SHALL verificar que o `status_pagamento` atual não é `'confirmado'` antes de prosseguir.
2. WHEN o Sistema processa a baixa manual, THE Sistema SHALL atualizar `status_pagamento` para `'confirmado'`, registrar `data_pagamento` com o timestamp atual em UTC do servidor, registrar `metodo_pagamento` como `'manual'` e registrar o `organizador_id` no campo `confirmado_por` na Tabela_Inscricao.
3. WHEN o Sistema registra uma baixa manual, THE Sistema SHALL inserir um registro na Tabela_PaymentInfo com `payment_method = 'MANUAL'`, `status = 'CONFIRMED'`, `amount` igual ao valor da inscrição da edição, `confirmed_at` com o timestamp atual em UTC do servidor e `confirmed_by` com o `organizador_id`.
4. IF o valor da inscrição da edição for nulo ou zero no momento da confirmação manual, THEN THE Sistema SHALL retornar HTTP 422 com mensagem de erro informando que o valor não está disponível e não realizar alterações.
5. IF o `status_pagamento` já for `'confirmado'`, THEN THE Sistema SHALL retornar HTTP 409 com mensagem informando que o pagamento já está confirmado e não realizar alterações.

---

### Requisito 5: Webhook do Sicoob para Confirmação em Tempo Real

**User Story:** Como organizador, quero que confirmações de pagamento Pix enviadas pelo Sicoob via webhook sejam processadas automaticamente, para que a baixa ocorra em tempo real sem aguardar o ciclo de verificação periódica.

#### Critérios de Aceitação

1. WHEN a rota `POST /webhook/sicoob` recebe uma requisição do Sicoob com campo de tipo de evento indicando pagamento confirmado (ex: `"tipo": "PAGAMENTO_CONFIRMADO"` ou equivalente na API do Sicoob), THE Sistema SHALL identificar o registro correspondente na Tabela_PIX pelo campo `sicoob_id` presente no payload do webhook.
2. WHEN o Sistema identifica o registro na Tabela_PIX com `status != 'pago'`, THE Sistema SHALL atualizar atomicamente `status` da Tabela_PIX para `'pago'` e `status_pagamento` da Tabela_Inscricao correspondente para `'confirmado'`, com `data_pagamento` igual ao timestamp de liquidação do Pix presente no payload do webhook; se qualquer uma das atualizações falhar, nenhuma alteração deve ser persistida.
3. WHEN o Sistema processa com sucesso um evento de pagamento via webhook, THE Sistema SHALL retornar HTTP 200 com body `{"received": true}`.
4. IF o webhook receber um payload com `sicoob_id` não encontrado na Tabela_PIX, THEN THE Sistema SHALL registrar um log de aviso com o `sicoob_id` recebido e retornar HTTP 200 para evitar reenvios desnecessários pelo Sicoob.
5. IF o Sistema encontrar erro ao atualizar o banco de dados, THEN THE Sistema SHALL reverter quaisquer alterações parciais e retornar HTTP 500 para sinalizar ao Sicoob que o evento deve ser reenviado.
6. IF o webhook receber um evento com `sicoob_id` já com `status = 'pago'` na Tabela_PIX, THEN THE Sistema SHALL retornar HTTP 200 com body `{"received": true}` sem modificar nenhum registro.

---

### Requisito 6: Rastreabilidade e Auditoria de Pagamentos

**User Story:** Como organizador, quero que todas as confirmações de pagamento (automáticas, via webhook ou manuais) sejam registradas com origem e timestamp, para que eu possa auditar o histórico de cada inscrição.

#### Critérios de Aceitação

1. WHEN um pagamento é confirmado por qualquer origem, THE Sistema SHALL inserir um registro na Tabela_PaymentInfo com o campo `payment_method` preenchido com `'PIX_AUTO'` (verificação automática), `'PIX_WEBHOOK'` (webhook) ou `'MANUAL'` (baixa manual), e o campo `confirmed_at` preenchido com o timestamp UTC do momento da confirmação.
2. WHEN um pagamento é confirmado por origem `'PIX_AUTO'` ou `'PIX_WEBHOOK'`, THE Sistema SHALL preencher o campo `transaction_id` na Tabela_PaymentInfo com o `sicoob_id` correspondente.
3. THE Sistema SHALL garantir que cada `inscription_id` possua no máximo um registro com `status = 'CONFIRMED'` na Tabela_PaymentInfo, implementado por constraint de unicidade no banco de dados.
4. IF o Sistema detectar uma tentativa de inserir um segundo registro com `status = 'CONFIRMED'` para a mesma `inscription_id` na Tabela_PaymentInfo, THEN THE Sistema SHALL ignorar a inserção, registrar log de aviso com o `inscription_id` e a origem da tentativa duplicada, e não alterar dados existentes.
5. IF o Sistema falhar ao inserir o registro de auditoria na Tabela_PaymentInfo após confirmar um pagamento, THEN THE Sistema SHALL registrar o erro no log com o `inscription_id` e a origem, sem reverter a confirmação de pagamento já persistida na Tabela_Inscricao.

---

### Requisito 7: Segurança das Rotas de Verificação

**User Story:** Como desenvolvedor, quero que as rotas de verificação de pagamento sejam acessíveis apenas por requisições autorizadas, para evitar uso indevido.

#### Critérios de Aceitação

1. WHEN a rota `POST /verificar-pix` ou `POST /confirmar-pagamento-manual` recebe uma requisição, THE Sistema SHALL verificar se o header `x-internal-key` contém um valor idêntico ao da variável de ambiente `INTERNAL_API_KEY`.
2. IF as rotas de verificação receberem requisição com header `x-internal-key` ausente ou com valor divergente de `INTERNAL_API_KEY`, THEN THE Sistema SHALL retornar HTTP 403 sem executar nenhuma operação.
3. WHEN a rota `POST /webhook/sicoob` recebe uma requisição, THE Sistema SHALL validar a assinatura do webhook usando o header `x-sicoob-signature` enviado pelo Sicoob e a variável de ambiente `SICOOB_WEBHOOK_SECRET`.
4. IF a validação da assinatura do webhook falhar, THEN THE Sistema SHALL retornar HTTP 401, registrar log de aviso com o IP de origem, o timestamp da tentativa e o motivo da falha, e não processar o corpo da requisição.
5. IF a variável de ambiente `INTERNAL_API_KEY` não estiver configurada, THEN THE Sistema SHALL tratar toda requisição com header `x-internal-key` como não autorizada e retornar HTTP 403.
