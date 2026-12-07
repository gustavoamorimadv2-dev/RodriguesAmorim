import test from 'node:test';
import assert from 'node:assert/strict';
import {historyRow,billingHistory} from '../history.js';
test('histórico não revela CPF, telefone ou campos privados e não inventa mensagem',()=>{
  const row=historyRow('key',{clientId:'c',installmentId:'p',status:'uncertain',createdAt:new Date('2026-12-07T12:00:00Z'),secret:'hidden'},{nome:'Cliente',cpf:'secret',numeros:'secret',honorarios:[{id_parcela:'p',valor:100}]});
  assert.equal(row.status,'uncertain');assert.equal(row.message,null);assert.equal(row.amount,null);
  assert.equal(row.createdAt,'2026-12-07T12:00:00.000Z');assert.ok(!JSON.stringify(row).includes('secret'));
});
test('cursor inválido é rejeitado antes de consultar banco',async()=>{
  await assert.rejects(()=>billingHistory({cursor:'../secret'}),TypeError);
});
