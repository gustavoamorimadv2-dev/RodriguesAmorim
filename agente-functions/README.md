# Cobranças da Rodrigues & Amorim

A assistente lê as parcelas vencidas no CRM, solicita uma previsão de pagamento integral e registra a data que o titular confirma. Não renegocia, não concede descontos, não altera o vencimento e não dá baixa em parcelas. A ligação usa um roteiro guiado em português do Brasil com reconhecimento de fala e teclado. O SMS envia um lembrete. As respostas por SMS pausam a automação para análise da equipe, sem criar promessas automaticamente.

## Teste sem contato com clientes

Na pasta `agente-functions`, use Node.js 22. Os comandos abaixo não usam credenciais nem acessam a rede.

```sh
npm test
npm run simular -- "vou pagar amanhã"
npm run simular -- "já paguei"
npm run simular -- "quero desconto"
```

A simulação tem uma data e uma parcela fictícias. Na ligação, a assistente se identifica, pede a confirmação do primeiro nome e solicita os quatro algarismos imediatamente anteriores ao traço no número do processo. Essa referência é uma verificação básica e pode ser pública. Use apenas o telefone do titular já conferido. Não peça senha ou código de autenticação.

## Implantação no CRM

1. Use o projeto Firebase `rodrigues-amr` e a configuração isolada `firebase.agente.json`. Confirme que a base Firestore `whatsapp-automation` está protegida contra leitura e gravação diretas pelos clientes. O painel usa o login Firebase da equipe e verifica o cadastro em `portal_equipe`. O agente só lê a coleção de clientes na base padrão.
2. No banco protegido, crie `ra_cobranca_config/escritorio` com a programação desligada. Inclua em `operadores` apenas os UIDs de quem pode registrar a autorização ou pausar um cadastro. A ausência de configuração mantém os envios desligados.

```json
{
  "ativo": false,
  "voz": false,
  "sms": false,
  "retornoSmsValidado": false,
  "maxDiario": 5,
  "feriados": [],
  "operadores": []
}
```

3. Guarde `RA_TWILIO` no Google Secret Manager do projeto. Use um objeto JSON com os campos `conta` (Account SID), `token` (Auth Token para validação de assinaturas) e `origem` (número de voz em E.164). Inclua `servicoSms` apenas quando houver um Messaging Service dedicado. Não coloque valores no código, no frontend ou nos argumentos de comandos. Autorize somente os serviços necessários. A função do painel não usa esse segredo.
4. Com o Firebase CLI autenticado, execute na raiz do repositório. A implantação cria uma tarefa agendada. Mantenha `ativo` desligado durante os testes.

```sh
cd agente-functions
npm install --ignore-scripts --no-fund --no-audit
npm test
cd ..
firebase deploy --config firebase.agente.json --project rodrigues-amr --only functions:agente-ra
```

5. Verifique que o painel recusa acesso sem token, que o retorno recusa requisições sem assinatura válida e que a conta autorizada consegue abrir a seção **Promessas de pagamento**. Publique juntos `cobranca.html` e `assets/agente-cobranca.js` após validar o serviço. O painel permite consultar promessas, fila e histórico. A permissão do titular é vinculada ao cadastro, ao telefone, aos canais e à referência da autorização. Alterações relevantes exigem nova conferência.

## Canais e operação

- O comando `node scripts/verificar.js` usa a variável de ambiente protegida `RA_TWILIO` para consultas de leitura. Não envia mensagens nem faz ligações. Antes de processar a fila, a rotina exige confirmação de conta ativa e valida cada canal. A checagem da conta não garante saldo para todas as operações.
- Na voz, a função define o endereço de resposta em cada chamada de saída. Preserve a configuração de chamadas recebidas no número existente. A gravação fica desligada. Data e total são repetidos antes da confirmação explícita. Se a resposta for ambígua, não se registra promessa.
- Para SMS, confira a [orientação da Twilio para o Brasil](https://www.twilio.com/en-us/guidelines/br/sms). É necessário um remetente compatível com automação e com retorno de mensagens. Configure o serviço dedicado para usar POST em `https://us-central1-rodrigues-amr.cloudfunctions.net/raRetornoTwilio?tipo=entrada`. Só habilite `retornoSmsValidado` após validar o remetente e testar entrega e bloqueio por STOP em número de teste autorizado. A verificação por API do endereço não comprova a entrega.
- O agendamento é de segunda a sexta às 10h de São Paulo. Preencha `feriados` com as datas a excluir no formato AAAA-MM-DD. A configuração inicial limita o total a cinco tentativas diárias. A ligação exige pelo menos três dias de atraso. Há intervalo mínimo de 48 horas entre contatos e limite de uma tentativa por canal para o mesmo conjunto de parcelas.
- Comece com um cadastro de teste autorizado. Habilite explicitamente somente o canal validado e a chave geral. Para suspender novos contatos, defina `ativo` como falso. Essa ação não desfaz mensagens já aceitas pela operadora nem cancela a assinatura do número.
- Número incorreto, pedido de interrupção, alegação de pagamento ou pedido de negociação suspendem novas tentativas. Acompanhe as exceções no histórico. A promessa mantém a cobrança suspensa mesmo se a data passar. A rotina verifica se todas as parcelas prometidas foram marcadas como pagas pela equipe no CRM antes de liberar outro ciclo. A confirmação e os valores originais ficam em `ra_cobranca_promessas`.
