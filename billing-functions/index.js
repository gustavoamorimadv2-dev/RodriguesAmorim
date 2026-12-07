import {onRequest} from 'firebase-functions/v2/https';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {billingHistory} from './history.js';
initializeApp();
const db=getFirestore(),logDb=getFirestore('whatsapp-automation');
export const historicoCobrancas=onRequest({region:'us-central1',maxInstances:2,timeoutSeconds:30,cors:['https://www.gruporodriguesamorim.com','https://gruporodriguesamorim.com','https://rodrigues-amr.web.app']},async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).json({error:'Método inválido.'});
  let uid;
  try{uid=(await getAuth().verifyIdToken((req.headers.authorization||'').replace(/^Bearer /,''),true)).uid;}
  catch{return res.status(401).json({error:'Entre novamente no CRM.'});}
  try{
    if(!(await db.collection('portal_equipe').doc(uid).get()).exists)return res.status(403).json({error:'Acesso restrito à equipe.'});
    if(req.query.cursor!==undefined&&typeof req.query.cursor!=='string')return res.sendStatus(400);
    const history=await billingHistory({db,logDb,cursor:req.query.cursor});
    res.json({...history,bank:{configured:false},schedule:{hour:9,timezone:'America/Sao_Paulo',daysBefore:3},legacyEnabled:(await logDb.collection('whatsapp_config').doc('office').get()).data()?.enabled===true});
  }catch(error){if(error instanceof TypeError)return res.status(400).json({error:'Página inválida.'});console.error('billing-history',error.code||error.name);res.status(500).json({error:'Não foi possível carregar o histórico.'});}
});
