import { createRoot } from 'react-dom/client';
import { connectionRequest } from './api';
import '../styles.css';
const root=createRoot(document.getElementById('root')!);
const params=new URLSearchParams(location.search);
// Remove the authorization code before any further application work or navigation.
history.replaceState({},'',location.pathname);
root.render(<main className="panel"><h1>Finishing authorization…</h1><p role="status">Checking your account and permissions.</p></main>);
void connectionRequest('callback',{state:params.get('state'),code:params.get('code'),denied:params.has('error')}).then(()=>{
 root.render(<main className="panel"><h1>Account authorized</h1><p>Select resources and confirm sharing in Connections before import begins.</p><a href="/">Return to Romp</a></main>);
}).catch((e:Error)=>root.render(<main className="panel"><h1>Authorization incomplete</h1><p role="alert">{e.message}</p><a href="/">Return to Romp and try again</a></main>));
