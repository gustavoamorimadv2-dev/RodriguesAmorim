import twilio from 'twilio';
import {validarLinha} from '../linha.js';

try {
  const c=JSON.parse(process.env.RA_TWILIO||'{}');
  if (!c.conta || !c.token) throw Error();
  const api=twilio(c.conta,c.token,{autoRetry:false,timeout:8000});
  const status=await validarLinha(api,c,{ativo:true,voz:true,sms:true,retornoSmsValidado:true});
  console.log('Origem de voz e permissão para o Brasil',status.voz?'confirmadas':'pendentes');
  console.log('Retorno do serviço de mensagens',status.sms?'configurado':'pendente');
  console.log('Nenhuma chamada ou mensagem iniciada.');
  if (!status.voz || (c.servicoSms && !status.sms)) process.exitCode=1;
} catch {
  console.error('Configuração indisponível. Verifique RA_TWILIO no ambiente protegido.');
  process.exitCode=1;
}
