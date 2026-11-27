import {supabase} from "./supabase-config.js";
import {requireUser,$,money,status} from "./app-common.js";
async function init(){
  const user=await requireUser();if(!user)return;
  const {data:memberships,error}=await supabase.from("group_members").select("group_id").eq("user_id",user.id);
  if(error){status(error.message,"error");return;}
  const ids=[...new Set((memberships||[]).map(x=>x.group_id))];
  if(!ids.length){$("ins-categories").innerHTML='<div class="empty">Join a group to see insights.</div>';return;}
  const {data:rows,error:expenseError}=await supabase.from("expenses").select("amount_paise,category").in("group_id",ids);
  if(expenseError){status(expenseError.message,"error");return;}
  const expenses=rows||[],total=expenses.reduce((sum,x)=>sum+(Number(x.amount_paise)||0),0);
  $("ins-total").textContent=money(total);$("ins-count").textContent=expenses.length;$("ins-average").textContent=money(expenses.length?Math.round(total/expenses.length):0);
  const categories={};expenses.forEach(x=>categories[x.category||"Other"]=(categories[x.category||"Other"]||0)+(Number(x.amount_paise)||0));
  $("ins-categories").innerHTML="";
  Object.entries(categories).sort((a,b)=>b[1]-a[1]).forEach(([name,value])=>{const row=document.createElement("div");row.className="data-row";row.innerHTML='<strong></strong><b></b>';row.firstChild.textContent=name;row.lastChild.textContent=money(value);$("ins-categories").append(row);});
  if(!expenses.length)$("ins-categories").innerHTML='<div class="empty">Add expenses to see insights.</div>';
}
init().catch(e=>status(e.message||"Unable to load insights.","error"));
