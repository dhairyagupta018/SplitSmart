import { supabase } from "./supabase-config.js";
const message = document.getElementById("auth-message");
const showMessage = (text, success=false) => { if(!message) return; message.textContent=text; message.className=success?"message success":"message"; };

const loginForm = document.getElementById("login-form");
if (loginForm) loginForm.addEventListener("submit", async (e) => {
  e.preventDefault(); showMessage("Signing you in…");
  const email=document.getElementById("email").value.trim();
  const password=document.getElementById("password").value;
  const {error}=await supabase.auth.signInWithPassword({email,password});
  if(error){showMessage(error.message);return;}
  window.location.href="dashboard.html";
});

const signupForm = document.getElementById("signup-form");
if (signupForm) signupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const full_name=document.getElementById("full-name").value.trim();
  const username=document.getElementById("username").value.trim().replace(/^@/,"").toLowerCase();
  const email=document.getElementById("email").value.trim();
  const password=document.getElementById("password").value;
  const confirm=document.getElementById("confirm-password").value;
  if(!/^[a-z0-9_]{3,24}$/.test(username)){showMessage("Username must be 3–24 characters: letters, numbers or underscores.");return;}
  if(password!==confirm){showMessage("Your passwords do not match.");return;}
  if(password.length<8){showMessage("Use a password with at least 8 characters.");return;}
  showMessage("Creating your account…");
  const {data,error}=await supabase.auth.signUp({email,password,options:{data:{full_name,username}}});
  if(error){showMessage(error.message);return;}
  if(data.session){window.location.href="dashboard.html";return;}
  showMessage("Account created. Check your email to confirm your account, then log in.",true);
});

const resetForm=document.getElementById("reset-form");
if(resetForm) resetForm.addEventListener("submit",async(e)=>{
  e.preventDefault();showMessage("Sending reset link…");
  const email=document.getElementById("email").value.trim();
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+"/update-password.html"});
  if(error){showMessage(error.message);return;}
  showMessage("If an account exists for that email, a reset link has been sent.",true);
});
