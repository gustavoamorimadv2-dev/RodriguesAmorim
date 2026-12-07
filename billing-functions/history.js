export function historyRow(id, row, client = {}) {
  const iso = value => value?.toDate ? value.toDate().toISOString() : value instanceof Date ? value.toISOString() : null;
  const p = Array.isArray(client.honorarios) ? client.honorarios.find(p => p.id_parcela === row.installmentId) : null;
  return {id, clientId:row.clientId || '', clientName:row.clientName || client.nome || 'Cliente indisponível', installment: p?.parcela || row.installmentId || '', amount:row.amount ?? null, dueDate:row.dueDate || '', status:row.status || 'unknown', createdAt:iso(row.createdAt), sentAt:iso(row.sentAt), engine:row.engine || 'CRM', message:row.message || null};
}
export async function billingHistory({db, logDb, cursor}) {
  if (cursor && !/^[a-f0-9]{64}$/.test(cursor)) throw new TypeError('Cursor inválido');
  let q = logDb.collection('whatsapp_envios').orderBy('__name__').limit(101);
  if(cursor) q=q.startAfter(cursor);
  const records=await q.get();
  const page=records.docs.slice(0,100);
  const ids=[...new Set(page.map(r=>r.data().clientId).filter(id=>typeof id==='string' && id && !id.includes('/')))];
  const clients=ids.length ? await db.getAll(...ids.map(id=>db.collection('clientes').doc(id))) : [];
  const names=new Map(clients.map(c=>[c.id,c.data() || {}]));
  return {items:page.map(r=>historyRow(r.id,r.data(),names.get(r.data().clientId))),nextCursor:records.docs.length>100?page.at(-1).id:null};
}
