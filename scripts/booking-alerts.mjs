// Trusted scheduler only. No inbound webhook or browser credential.
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

const address = value => typeof value === "string" && value.length <= 254 &&
  /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value);
const date = new Intl.DateTimeFormat("en-US", {
  timeZone:"America/Denver", dateStyle:"medium", timeStyle:"short"
});
export function bookingMessage(job, config) {
  const staff = job.audience === "staff";
  const to = staff ? config.staff : job.email;
  if (!["customer","staff"].includes(job.audience) || !address(to) ||
      !/^[0-9a-f-]{36}$/.test(job.event) || !job.items?.length)
    throw Error("Review recipient and rental lines.");
  const lines = job.items.map(item => {
    if (!item.equipment || !(item.quantity > 0)) throw Error("Incomplete line.");
    return item.quantity+" x "+item.equipment+"\n"+date.format(new Date(item.start))+" to "+date.format(new Date(item.end));
  });
  const intro = staff
    ? "A new request is waiting. Open Rentals in the staff dashboard to review availability and contact the renter."
    : "Thanks for your request. We’ll check availability and contact you. Your reservation is not confirmed yet.";
  const body = ["Urban Cowboy Rentals",intro,"Requested equipment (Utah time)",...lines,"Reference "+job.event].join("\n\n");
  const mime = [
    "From: Urban Cowboy Rentals <"+config.sender+">", "To: "+to,
    "Subject: "+(staff ? "New rental request" : "We received your rental request")+" | Urban Cowboy Rentals",
    "Message-ID: <"+job.event+"."+job.audience+"@"+config.sender.split("@")[1]+">",
    "MIME-Version: 1.0","Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64","",Buffer.from(body).toString("base64").match(/.{1,76}/g).join("\r\n")
  ].join("\r\n");
  return Buffer.from(mime).toString("base64url");
}

export async function dispatchOne(client, config, send=fetch) {
  if (!address(config.sender) || !address(config.staff) || !config.token?.trim())
    throw Error("Configure the Gmail sender first.");
  const {data:job,error}=await client.rpc("claim_booking_mail");
  if (error) throw Error("Claim unconfirmed.");
  if (!job) return "idle";
  if (job.suppressed) return "suppressed";
  let code=null, id=null;
  try {
    const raw=bookingMessage(job,config);
    const response=await send("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{Authorization:"Bearer "+config.token,"Content-Type":"application/json"},
      body:JSON.stringify({raw})
    });
    code=response.status;
    if (response.ok) {
      const message=await response.json();
      if (typeof message.id==="string") id=message.id;
    }
  } catch {
    // A lost response is ambiguous. Retain the attempt for manual review.
  }
  const result=await client.rpc("finish_booking_mail",{
    attempt:job.attempt,response_code:code,message_id:id
  });
  if (result.error || !result.data) throw Error("Reconcile the unfinished attempt.");
  return result.data;
}

export async function runBatch(env, send=fetch, connect=createClient) {
  if (env.UCR_DISPATCH_ENABLED!=="true" || env.UCR_MAIL_TRANSPORT!=="gmail-v1")
    throw Error("Dispatch disabled.");
  const {UCR_GMAIL_CLIENT_ID:client_id,UCR_GMAIL_CLIENT_SECRET:client_secret,
    UCR_GMAIL_REFRESH_TOKEN:refresh_token,UCR_GMAIL_FROM:sender,UCR_STAFF_EMAIL:staff}=env;
  if (![client_id,client_secret,refresh_token].every(x=>x?.trim()) || !address(sender) || !address(staff))
    throw Error("Missing Gmail configuration.");
  const tokenResponse=await send("https://oauth2.googleapis.com/token",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id,client_secret,refresh_token,grant_type:"refresh_token"})
  });
  if (!tokenResponse.ok) throw Error("Gmail sign-in failed.");
  const {access_token:token}=await tokenResponse.json();
  const client=connect(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false}});
  let review=0;
  for(let i=0;i<20;i++){
    const state=await dispatchOne(client,{sender,staff,token},send);
    if(state==="idle") break;
    if(state!=="accepted" && state!=="suppressed") review++;
  }
  return review;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    if(await runBatch(process.env)) {
      console.error("Review individual booking email outcomes.");
      process.exitCode=1;
    }
  } catch {
    console.error("Booking mail stopped. Check configuration and open attempts before retrying.");
    process.exitCode=1;
  }
}
