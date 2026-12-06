import { client } from '../client';
export async function connectionRequest<T>(action:string,body:Record<string,unknown>):Promise<T>{
 const session=await client?.auth.getSession();const token=session?.data.session?.access_token;
 if(!token)throw new Error('Sign in again to manage connections.');
 const response=await fetch(`/api/connections/${action}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
 const data=await response.json();if(!response.ok)throw new Error(data.error??'Connection request failed.');return data as T;
}
