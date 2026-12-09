'use strict';

const fs = require('fs');

/**
 * Le um segredo em texto (certificado, chave) de uma destas fontes, nesta ordem:
 *   <PREFIXO>_CONTENT  conteudo em base64 (como o Cloud Run recebe hoje)
 *   <PREFIXO>_PATH     caminho de um arquivo (uso local)
 * Devolve undefined quando nenhum dos dois existe.
 */
function lerSegredo(prefixo) {
  const base64 = process.env[`${prefixo}_CONTENT`];
  if (base64) return Buffer.from(base64, 'base64').toString('utf-8');

  const caminho = process.env[`${prefixo}_PATH`];
  if (caminho) return fs.readFileSync(caminho, 'utf-8');

  return undefined;
}

/** Le uma variavel obrigatoria; sem ela o provedor nao funciona. */
function exigirVariavel(nome) {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Variavel de ambiente ausente: ${nome}`);
  return valor;
}

module.exports = { lerSegredo, exigirVariavel };
