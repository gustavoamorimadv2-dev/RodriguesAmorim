import {canais} from './fila.js';
import {retorno} from './servico.js';

// Inspeção somente de leitura. Uma indisponibilidade não habilita o canal por padrão.
export async function validarLinha(tw, c, cfg) {
  const validar=canais(cfg,c), ok={voz:false,sms:false};
  if (!validar.voz && !validar.sms) return ok;
  try {
    const conta=await tw.api.v2010.accounts(c.conta).fetch();
    if (conta.sid!==c.conta || conta.status!=='active') return ok;
  } catch { return ok; }
  if (validar.voz) {
    try {
      const [linhas,permissoes]=await Promise.all([
        tw.incomingPhoneNumbers.list({phoneNumber:c.origem,limit:2}),
        tw.voice.v1.dialingPermissions.countries.list({isoCode:'BR',limit:2})
      ]);
      ok.voz=linhas.some(l=>l.phoneNumber===c.origem && l.capabilities?.voice===true &&
        (!l.accountSid || l.accountSid===c.conta)) &&
        permissoes.some(p=>p.isoCode==='BR' && p.lowRiskNumbersEnabled===true);
    } catch { ok.voz=false; }
  }
  if (validar.sms) {
    try {
      const s=await tw.messaging.v1.services(c.servicoSms).fetch();
      ok.sms=s.accountSid===c.conta && s.sid===c.servicoSms && s.inboundMethod==='POST' &&
        s.useInboundWebhookOnNumber===false && s.inboundRequestUrl===retorno+'?tipo=entrada';
    } catch { ok.sms=false; }
  }
  return ok;
}
