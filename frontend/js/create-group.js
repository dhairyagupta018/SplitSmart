import { supabase } from "./supabase-config.js";
const form=document.getElementById("create-group-form");
const message=document.getElementById("group-message");
const button=document.getElementById("create-button");
document.querySelectorAll(".type-option").forEach(option=>option.addEventListener("click",()=>{
  document.querySelectorAll(".type-option").forEach(x=>x.classList.remove("selected"));
  option.classList.add("selected");option.querySelector("input").checked=true;
}));
form.addEventListener("submit",async(e)=>{
  e.preventDefault();message.textContent="";message.className="message";
  const name=document.getElementById("group-name").value.trim();
  const group_type=document.querySelector('input[name="group-type"]:checked')?.value;
  if(!name){message.textContent="Please enter a group name.";return;}
  button.disabled=true;button.textContent="Creating group…";
  try{
    const {data:{user},error:userError}=await supabase.auth.getUser();
    if(userError)throw userError;
    if(!user){window.location.href="login.html";return;}
    const {error}=await supabase.from("groups").insert({name,group_type,created_by:user.id});
    if(error)throw error;
    message.textContent="Your group has been created successfully.";message.className="message success";
    button.textContent="Created ✓";
    setTimeout(()=>window.location.href="dashboard.html",900);
  }catch(err){console.error(err);message.textContent=err.message||"Could not create the group.";button.disabled=false;button.textContent="Create group →";}
});
