import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {onRequest} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {defineSecret} from 'firebase-functions/params';
import twilio from 'twilio';
import {criarServico, retorno} from './servico.js';
import {validarLinha} from './linha.js';

initializeApp();
const db=getFirestore(), privado=getFirestore('whatsapp-automation');
const servico=criarServico({db,privado,hash:s=>createHash('sha256').update(s).digest('hex')});
const opcoes={region:'us-central1',maxInstances:3,timeoutSeconds:30};
const segredo=defineSecret('RA_TWILIO');
const origens=['https://www.gruporodriguesamorim.com','https://gruporodriguesamorim.com','https://rodrigues-amr.web.app'];
function verificarProjeto() {
  if(process.env.GCLOUD_PROJECT!=='rodrigues-amr') throw new Error('Projeto inesperado');
}
function credenciais() {
  verificarProjeto();
  const c=JSON.parse(segredo.value());
  if(!/^AC[a-f0-9]{32}$/i.test(c.conta||'')||typeof c.token!=='string'||c.token.length<20)
    throw new Error('Configuração Twilio incompleta');
  return c;
}
export const raPainelAgente=onRequest({...opcoes,cors:origens},async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if (!['GET','POST'].includes(req.method)) return res.sendStatus(405);
  const match=/^Bearer (\S+)$/.exec(req.get('authorization')||'');
  if (!match) return res.sendStatus(401);
  let uid;
  try { uid=(await getAuth().verifyIdToken(match[1],true)).uid; }
  catch { return res.sendStatus(401); }
  try {
    verificarProjeto();
    const equipe=await db.collection('portal_equipe').doc(uid).get();
    if(!equipe.exists || equipe.data()?.ativo===false) return res.sendStatus(403);
    if(req.method==='GET') return res.json(await servico.painel(uid));
    if(!req.is('application/json')||!origens.includes(req.get('origin'))) return res.sendStatus(403);
    const status=await servico.cadastrar(uid,req.body);
    return res.status(status).json({ok:status===200});
  } catch { return res.sendStatus(503); }
});

export const raCobrancaDiaria=onSchedule({
  region:opcoes.region,schedule:'0 10 * * 1-5',timeZone:'America/Sao_Paulo',
  maxInstances:1,concurrency:1,retryCount:0,timeoutSeconds:540,secrets:[segredo]
},async()=>{
  const cfg=(await privado.collection('ra_cobranca_config').doc('escritorio').get()).data();
  if (cfg?.ativo!==true || (cfg.voz!==true && cfg.sms!==true)) return;
  const c=credenciais();
  const api=twilio(c.conta,c.token,{autoRetry:false,timeout:8000});
  const ok=await validarLinha(api,c,cfg);
  if ((cfg.voz&&!ok.voz)||(cfg.sms&&!ok.sms)) console.warn('Canal não validado',ok);
  if (!ok.voz && !ok.sms) return;
  const resultado=await servico.processar({...c,origem:ok.voz?c.origem:'',servicoSms:ok.sms?c.servicoSms:''},api);
  console.info('Agente RA',resultado);
});

export const raRetornoTwilio=onRequest({...opcoes,secrets:[segredo]},async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.method!=='POST'||!req.is('application/x-www-form-urlencoded')) return res.sendStatus(405);
  try {
    const c=credenciais(), b=req.body;
    const query=req.originalUrl.includes('?')?req.originalUrl.slice(req.originalUrl.indexOf('?')):'';
    const ok=/^\?tipo=(?:entrada|(?:status|voz)&id=[A-Za-z0-9]{20}(?:&turno=\d{1,2})?)$/.test(query);
    if(!ok||!b||b.AccountSid!==c.conta||Object.values(b).some(v=>typeof v!=='string')||
        !twilio.validateRequest(c.token,req.get('X-Twilio-Signature')||'',retorno+query,b)) return res.sendStatus(403);
    const resposta=await servico.responder(Object.fromEntries(new URLSearchParams(query)),b,c);
    return res.type('text/xml').send(resposta);
  } catch { return res.sendStatus(503); }
});
