// Teste de mesa sem SDK, credencial, rede ou base de produção.
import {roteiro,transicao} from '../conversa.js';
import {carteira} from '../dominio.js';
const dia='2026-12-29';
const debito=carteira({status:'fechado',honorarios:[
  {id_parcela:'exemplo',valor:'500,00',vencimento:'2026-12-15',status:'Pendente'}
]},dia);
let estado={etapa:'inicio'};
for(const b of [{},{Digits:'1'},{Digits:'4567'},{SpeechResult:process.argv.slice(2).join(' ')||'vou pagar amanhã'},{SpeechResult:'sim'}]){
  if(estado.etapa==='fim')break;
  if(b.SpeechResult) console.log('Cliente —', b.SpeechResult);
  if(b.Digits) console.log('Cliente — teclas de demonstração');
  estado=transicao(estado,b,dia,'4567');
  console.log('Assistente —',roteiro(estado,debito,'Ana'));
}
console.log('Simulação encerrada',estado);
