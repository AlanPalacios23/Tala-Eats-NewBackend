// Private pilot: PM2 bounds consecutive unstable starts, not lifetime restarts.
// Fatal state/identity/lease loss (78) stops for manual review.
const path=require('node:path');
const os=require('node:os');
const root=path.resolve(__dirname,'..');
module.exports={apps:[{name:'tala-eats-telegram',cwd:root,script:path.join(root,'modules/integration/node_modules/.bin/tsx'),interpreter:'none',args:['--no-experimental-strip-types','--env-file='+path.join(os.homedir(),'.config/tala-telegram/pilot.env'),path.join(root,'scripts/telegram-bot-runtime.mjs')],instances:1,exec_mode:'fork',autorestart:true,min_uptime:30000,max_restarts:5,restart_delay:5000,kill_timeout:40000,stop_exit_codes:[0,78]}]};
