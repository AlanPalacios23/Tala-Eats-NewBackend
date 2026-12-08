/** Offline navigation preview. No network, credentials, DB or purchases. */
import {createInterface} from 'node:readline/promises';
import {navigateBot,botHome} from '../src/modules/whatsapp/bot-navigation.ts';
const io=createInterface({input:process.stdin,output:process.stdout});
let space=null;
const print=reply=>{console.log('\nTALA EATS: '+reply.body);if(reply.type==='buttons')for(const b of reply.buttons)console.log('  '+b.id+' — '+b.title);};
try{print(botHome(null));while(true){const line=(await io.question('\nTú: ')).trim();if(line==='salir')break;if(!line)continue;const result=navigateBot(space,{sender:'5212345678901',providerId:'wamid.preview',timestamp:'1796660000',text:line,...(line.startsWith('food.')?{kind:'button'}:{})});space=result.space;if('reply' in result)print(result.reply);else console.log('Ruta al motor de cliente (sin DB): '+result.message.text);}}finally{io.close();}
