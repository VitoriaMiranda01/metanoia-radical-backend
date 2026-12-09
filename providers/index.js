'use strict';

const sicoob = require('./sicoob');
const sicredi = require('./sicredi');

const PROVEDORES = { sicoob, sicredi };

/**
 * Provedor Pix ativo, escolhido pela variavel PIX_PROVEDOR (sicoob | sicredi).
 * Sem a variavel, continua no Sicoob -- o comportamento atual. Trocar o valor
 * no Cloud Run vira (ou desvira) o banco sem publicar codigo novo.
 */
function provedorAtivo() {
  const nome = (process.env.PIX_PROVEDOR || 'sicoob').trim().toLowerCase();
  const provedor = PROVEDORES[nome];
  if (!provedor) throw new Error(`PIX_PROVEDOR invalido: ${nome}`);
  return provedor;
}

module.exports = { provedorAtivo };
