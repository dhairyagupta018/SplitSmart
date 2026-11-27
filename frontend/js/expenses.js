import {supabase} from "./supabase-config.js";
import {requireUser,$,money,status} from "./app-common.js";
async function init(){
  const user=await requireUser(); if(!user)return;
  const {data:memberships,error}=await supabase.from("group_members").select("group_id").eq("user_id",user.id);
  if(error){status(error.message,"error");return;}
  const ids=[...new Set((memberships||[]).map(x=>x.group_id))];
  if(!ids.length){$("expense-rows").innerHTML='<tr><td colspan="5">No expenses yet. Create a group to get started.</td></tr>';return;}
  const [{data:expenses,error:expenseError},{data:groups}]=await Promise.all([
    supabase.from("expenses").select("id,title,amount_paise,category,expense_date,group_id,paid_by,created_at").in("group_id",ids).order("created_at",{ascending:false}).limit(300),
    supabase.from("groups").select("id,name").in("id",ids)
  ]);
  if(expenseError){status(expenseError.message,"error");return;}
  const groupNames=Object.fromEntries((groups||[]).map(g=>[g.id,g.name]));
  $("expense-rows").innerHTML="";
  (expenses||[]).forEach(expense=>{
    const tr=document.createElement("tr");tr.innerHTML='<td></td><td></td><td></td><td></td><td class="amount"></td>';
    tr.children[0].textContent=expense.title;tr.children[1].textContent=groupNames[expense.group_id]||"Group";
    tr.children[2].textContent=expense.category||"Other";tr.children[3].textContent=expense.expense_date?new Date(`${expense.expense_date}T00:00:00`).toLocaleDateString("en-IN"):"—";
    tr.children[4].textContent=money(expense.amount_paise);$("expense-rows").append(tr);
  });
  if(!expenses?.length)$("expense-rows").innerHTML='<tr><td colspan="5">No expenses recorded yet.</td></tr>';
}
init().catch(e=>status(e.message||"Unable to load expenses.","error"));
