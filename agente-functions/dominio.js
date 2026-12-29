// Datas civis do escritório. As parcelas nunca são convertidas para horário local do servidor.
const zona = 'America/Sao_Paulo';
const diaMs = 86400000;
const meses = 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const dias = 'domingo segunda terca quarta quinta sexta sabado'.split(' ');
const limpo = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const digitos = s => String(s ?? '').replace(/\D/g, '');
const dois = n => String(n).padStart(2, '0');

export function hoje(ms = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:zona}).format(new Date(ms));
}
export function horario(ms) {
  const data = hoje(ms);
  const hora = Number(new Intl.DateTimeFormat('pt-BR', {
    timeZone:zona, hourCycle:'h23', hour:'2-digit'
  }).format(ms));
  return [1,2,3,4,5].includes(new Date(data).getUTCDay()) && hora >= 10 && hora < 16;
}
export function dataValida(s) {
  return typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
}
export function somaDias(data,n) {
  return new Date(Date.parse(data) + n*diaMs).toISOString().slice(0,10);
}
export function dataFalada(s) {
  const [ano,mes,dia] = s.split('-').map(Number);
  return dia + ' de ' + meses[mes-1] + ' de ' + ano;
}
export function dinheiro(n) {
  const v = Math.floor(n / 100), c = n % 100;
  return v + (v === 1 ? ' real' : ' reais') + (c ? ' e ' + c + (c === 1 ? ' centavo' : ' centavos') : '');
}
export function centavos(valor) {
  if (typeof valor === 'number') {
    const n = Math.round(valor*100);
    return Number.isSafeInteger(n) && n>0 && Math.abs(valor*100-n)<1e-6 ? n : null;
  }
  const s = String(valor ?? '').replace(/^R\$\s*/, '').trim();
  if (!/^(?:(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?|\d+\.\d{1,2})$/.test(s)) return null;
  // Uma única separação por ponto com três dígitos é ambígua sem vírgula.
  if (/^\d+\.\d{3}$/.test(s)) return null;
  return centavos(Number(s.includes(',') ? s.replace(/\./g,'').replace(',','.') : s));
}
export function telefone(raw) {
  const s = limpo(raw).replace(/^tel:\s*/, '').replace(/[\u200e\u200f\u202a-\u202e]/g, '');
  if (!/^\+?[\d ().-]+$/.test(s)) return '';
  let n = digitos(s);
  if (n.length >= 12 && n.startsWith('55')) n = n.slice(2);
  if (!/^(?:1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])(?:9\d{8}|[2-5]\d{7})$/.test(n)) return '';
  return '+55' + n;
}
export function carteira(c, dia) {
  if (c?.status !== 'fechado' || !Array.isArray(c.honorarios) || !dataValida(dia) ||
      c.arquivado || c.revogado || c.naoCobrar || c.cobrancaSuspensa ||
      !['','sem retorno'].includes(limpo(c.situacao))) return null;
  const parcelas = [], ids = new Set();
  for (const h of c.honorarios) {
    if (!h) return null;
    if (['pago','paga','quitada','quitado','cancelado','cancelada'].includes(limpo(h.status))) continue;
    if (!['pendente','em aberto','em atraso','atrasado','atrasada'].includes(limpo(h.status)) ||
        !dataValida(h.vencimento)) return null;
    if (h.vencimento >= dia) continue;
    const id = String(h.id_parcela ?? '').trim(), valor = centavos(h.valor);
    if (!id || ids.has(id) || !valor) return null;
    ids.add(id);
    parcelas.push({id, valor, vence:h.vencimento});
  }
  if (!parcelas.length) return null;
  parcelas.sort((a,b) => a.vence.localeCompare(b.vence) || a.id.localeCompare(b.id));
  const total = parcelas.reduce((a,b)=>a+b.valor,0);
  if (!Number.isSafeInteger(total)) return null;
  return {parcelas, total};
}

const ate19 = 'zero um dois tres quatro cinco seis sete oito nove dez onze doze treze quatorze quinze dezesseis dezessete dezoito dezenove'.split(' ');
function numero(s) {
  if (/^\d{1,2}$/.test(s)) return Number(s);
  if (s === 'primeiro') return 1;
  if (s === 'catorze') return 14;
  const i = ate19.indexOf(s);
  if (i !== -1) return i;
  const m = /^(vinte|trinta)(?: e ([a-z]+))?$/.exec(s);
  if (!m) return 0;
  const u = m[2] ? ate19.indexOf(m[2]) : 0;
  return u>=0 && u<10 ? (m[1]==='vinte'?20:30)+u : 0;
}
export function frase(texto) {
  return limpo(texto).replace(/[.!?,]+$/g,'').replace(/\s+/g,' ').trim();
}
// Interpreta somente uma data inequívoca. Não extrai data de recusa ou proposta parcial.
export function previsao(texto, base) {
  if (!dataValida(base)) return null;
  let s = frase(texto).replace(/^(?:(?:eu )?(?:vou pagar|pago|posso pagar|consigo pagar|pagarei|vou quitar|farei o pagamento)|o pagamento sera) /,'')
    .replace(/^(?:na|no|para|pra|em) /,'').replace(/^dia /,'');
  if (['hoje','amanha','depois de amanha'].includes(s)) return somaDias(base,['hoje','amanha','depois de amanha'].indexOf(s));
  const dow = dias.indexOf(s.replace(/[- ]feira$/,''));
  if (dow>=0) return somaDias(base,(dow-new Date(base).getUTCDay()+7)%7);
  let d, m, y;
  const fmt = /^(\d{1,2})[/-](\d{1,2})(?:[/-](20\d\d))?$/.exec(s);
  const falado = /^(.+?) de ([a-z]+|\d{1,2})(?: de (20\d\d))?$/.exec(s);
  if (fmt) {
    d=+fmt[1]; m=+fmt[2]; y=Number(fmt[3])||0;
  } else if (falado) {
    d=numero(falado[1]); m=numero(falado[2]) || meses.map(limpo).indexOf(falado[2])+1; y=Number(falado[3])||0;
  } else d=numero(s);
  if (!(d>=1 && d<=31) || (m!==undefined && !(m>=1 && m<=12))) return null;
  for (let j=0; j<=60; j++) {
    const candidate = somaDias(base,j);
    if (candidate.slice(-2) === dois(d) && (!m || candidate.slice(5,7) === dois(m)) &&
        (!y || +candidate.slice(0,4) === y)) return candidate;
  }
  return null;
}
export function interrupcao(texto) {
  const s = frase(texto);
  if (/^(stop|sair|parar|cancelar|pare|descadastrar|remover|fim|stopall|unsubscribe|quit|end|revoke|optout|cancel)\b/.test(s) ||
      /nao (?:me )?(?:ligue|liguem|ligar|mande|envie|quero receber|quero mais)|parem? de (?:ligar|enviar)|retire meu numero|nao entre em contato|nao autorizo/.test(s)) return 'bloqueado';
  if (/numero errado|nao sou|engano|desconheco|nao conheco/.test(s)) return 'numero_incorreto';
  if (/\b(desconto|acordo|negociar|renegociar|parcelar|parcial|metade|entrada|contestar|atendente|humano|discordo)\b/.test(s)) return 'equipe';
  if (!/\b(nao|nem)\b/.test(s) && /\b(paguei|ja foi pago|ja esta pago|quitei|pagamento feito|ja fiz o pagamento)\b/.test(s)) return 'conferir_pagamento';
  return '';
}
