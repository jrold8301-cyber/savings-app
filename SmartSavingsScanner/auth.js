// ACCOUNTS: sign up, log in and log out
const session = (() => {
    try { return JSON.parse(localStorage.getItem("session")); } catch (error) { return null; }
})();

function endSession() {
    localStorage.removeItem("session");
    location.reload();
}

document.head.insertAdjacentHTML("beforeend", `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Josefin+Sans&family=League+Spartan:wght@700&family=Archivo+Black&display=swap">`);

// Called by script.js after it has loaded
async function logOut() {
    if (!confirm("Log out? You need internet to log in again.")) return;
    try { await postToServer({ action: "logout" }); } catch (error) {}
    localStorage.removeItem("records:" + session.userId);
    endSession();
}

if (!session) (() => {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:0;z-index:100000;overflow:auto;background:#fff;";
    document.body.append(host);
    document.body.style.overflow = "hidden";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
* { box-sizing:border-box; margin:0; padding:0; font-family:"Josefin Sans", sans-serif; font-weight:400; }
:host { background:#fff; color:#76833a; }
.screen { display:none; flex-direction:column; align-items:center; max-width:430px; min-height:100vh; margin:auto; padding:24px; position:relative; animation:in .4s ease; }
.screen.active { display:flex; }
@keyframes in { from { opacity:0; transform:translateY(14px); } }
h1 { margin-top:16vh; text-align:center; font:700 34px/1.1 "League Spartan", sans-serif; }
h1 span { display:block; font:inherit; font-size:30px; }
.sub { color:#afafaf; margin:36px 0 28px; }
.link { background:none; border:0; color:#76833a; font-size:inherit; cursor:pointer; }
.field { position:relative; width:100%; margin-bottom:14px; }
.field input { width:100%; height:58px; padding:0 56px 0 18px; border:1px solid #e8e8e8; border-radius:6px; font-size:17px; color:#444; outline-color:#76833a; }
input::placeholder { color:#afafaf; }

/* one eye: closed = password hidden, open = password seen */
.eye { position:absolute; right:10px; top:50%; width:40px; height:40px; margin-top:-20px; background:none; border:0; cursor:pointer; }
.eye svg { width:30px; height:30px; fill:none; stroke:#000; stroke-width:2; stroke-linecap:round; }
.eye .open, .eye .closed { transform-origin:center; transition:transform .25s, opacity .25s; }
.eye .open, .eye.seen .closed { opacity:0; transform:scaleY(.1); }
.eye.seen .open { opacity:1; transform:scaleY(1); }

/* sign up button with lock */
.signup { position:relative; width:100%; height:62px; margin-top:44px; border:0; border-radius:6px; background:#857423; color:#fff; font-size:20px; cursor:pointer; opacity:.6; transition:opacity .3s; }
.signup.ready { opacity:1; }
.signup svg { position:absolute; left:36px; top:15px; width:32px; height:32px; fill:none; stroke:#fff; stroke-width:2; stroke-linecap:round; overflow:visible; }
.shackle { transform-origin:17px 11px; transition:transform .45s cubic-bezier(.3,1.8,.5,1); }
.ready .shackle { transform:translateY(-3px) rotate(35deg); }
.shake svg { animation:shake .4s; }
@keyframes shake { 25% { transform:translateX(-5px); } 75% { transform:translateX(5px); } }
.message { min-height:22px; margin-top:14px; text-align:center; font-size:15px; }

/* log in screen */
.help { position:absolute; top:24px; right:20px; background:#000; color:#fff; border:0; border-radius:30px; padding:11px 18px; font-size:16px; cursor:pointer; }
.logo { margin-top:15vh; font-size:72px; line-height:1; letter-spacing:-1px; }
.logo b { font-family:"Archivo Black", sans-serif; }
.logo i { position:relative; font-family:Georgia, serif; font-style:normal; }
.logo i::after { content:"$"; position:absolute; right:2px; top:-2px; width:22px; height:22px; border-radius:50%; background:#76833a; color:#fff; font:bold 15px/22px Arial; text-align:center; }
#displayName { margin:52px 0 44px; color:#666; font-size:21px; letter-spacing:2px; }
.box { background:#fafafa; border-radius:22px; }
.box label { position:absolute; left:20px; top:12px; font-size:15px; letter-spacing:1px; }
.box.field input { height:72px; padding-top:22px; background:none; border:0; border-radius:22px; }
.login { width:100%; height:64px; margin-top:auto; border:0; border-radius:20px; background:#b3c19d; color:#fff; font-size:21px; cursor:pointer; opacity:0; visibility:hidden; transform:translateY(30px); transition:.35s; }
.login.show { opacity:1; visibility:visible; transform:none; }
#create { margin-top:18px; font-size:15px; }
/* phone fit, smaller icons, soft glow */
.screen { min-height:100dvh; padding-bottom:calc(24px + env(safe-area-inset-bottom)); }
h1 { margin-top:12vh; font-size:clamp(26px, 8vw, 34px); }
h1 span { font-size:.88em; }
.logo { margin-top:12vh; font-size:clamp(52px, 17vw, 68px); }
.eye svg { width:21px; height:21px; }
.signup { height:54px; margin-top:28px; font-size:18px; }
.signup svg { left:24px; top:17px; width:20px; height:20px; }
.login { height:56px; font-size:19px; }
.login.show { animation:glow 1.8s ease-in-out infinite; }
@keyframes glow {
    0%, 100% { box-shadow:0 0 6px rgba(118,131,58,.35); }
    50% { box-shadow:0 0 18px rgba(118,131,58,.75); }
}
button { -webkit-tap-highlight-color:transparent; }
/* Savly green while typing */
.box { border:2px solid transparent; transition:border-color .3s, background .3s, box-shadow .3s; }
.login { background:#76833a; }
.help { top:18px; right:16px; padding:6px 11px; font-size:13px; }
/* same soft off-white for every text box */
.field:not(.box) input, .box { background:#f4f5f6; border:1px solid #dcdee1; box-shadow:0 1px 4px rgba(0,0,0,.06); }
.field:not(.box) input::placeholder, .box input::placeholder { color:#9d9fa3; }
/* boxes keep the same color while typing */
.field input, .field input:focus { outline:none; }
.field input:-webkit-autofill { box-shadow:0 0 0 100px #f4f5f6 inset; }
/* new green and smaller phone boxes */
h1, #toLogin, .logo, .box label, #forgot, #create { color:#9ee66f; }
.logo i::after { background:#9ee66f; color:#163300; }
.signup, .login { background:#9ee66f; color:#163300; }
.signup svg { stroke:#163300; }
.login.show { animation-name:limeGlow; }
@keyframes limeGlow {
    0%, 100% { box-shadow:0 0 6px rgba(158,230,111,.5); }
    50% { box-shadow:0 0 18px #9ee66f; }
}
form, #loginScreen .field { width:100%; max-width:300px; }
.field { max-width:300px; margin-bottom:10px; }
.field input { height:46px; font-size:16px; }
.box.field input { height:54px; padding-top:18px; }
.box, .box.field input { border-radius:14px; }
.box label { top:8px; left:18px; font-size:12px; }
.signup, .login { max-width:300px; height:46px; font-size:16px; border-radius:12px; }
.signup { display:block; margin:20px auto 0; }
.signup svg { top:13px; left:20px; }
.login { flex-shrink:0; }
#loginForm .login { margin-top:auto; }
</style>
<!-- 1. LOG IN -->
<section class="screen" id="loginScreen">
    <button class="help" type="button">&#9432; Help</button>
    <div class="logo"><b>Sav</b><i>ly</i></div>
    <p id="displayName">User</p>
    <form id="loginForm" style="display:contents" novalidate>
        <div class="field box" id="userBox">
            <label for="loginUser">Username</label>
            <input id="loginUser" placeholder="Enter username" maxlength="20" autocomplete="username">
        </div>
        <div class="field box">
            <label for="loginPass">Password</label>
            <input id="loginPass" type="password" placeholder="Enter password" autocomplete="current-password">
            <button class="eye" type="button"></button>
        </div>
        <button class="link" type="button" id="forgot">Forgot your Password?</button>
        <p class="message" id="loginMessage" aria-live="polite"></p>
        <button class="login" id="loginButton">Log in</button>
    </form>
    <button class="link" type="button" id="create">Create account</button>
</section>

<!-- 2. SIGN UP -->
<section class="screen active" id="signupScreen">
    <h1>Welcome to save your<span>Money</span></h1>
    <p class="sub">Already signed up? <button class="link" type="button" id="toLogin">Log in</button></p>
    <form id="signupForm" style="width:100%" novalidate>
        <div class="field"><input id="newUser" placeholder="Username" maxlength="20" autocomplete="username"></div>
        <div class="field">
            <input id="newPass" type="password" placeholder="Create password" autocomplete="new-password">
            <button class="eye" type="button"></button>
        </div>
        <button class="signup" id="signupButton">
            <svg viewBox="0 0 24 24"><path class="shackle" d="M7 11V7a5 5 0 0 1 10 0v4"/><rect x="4" y="11" width="16" height="11" rx="2"/><path d="M12 15v3"/></svg>
            Sign up
        </button>
    </form>
    <p class="message" id="signupMessage" aria-live="polite"></p>
</section>`;
    const $ = id => root.getElementById(id);
    const show = id => root.querySelectorAll(".screen").forEach(s => s.classList.toggle("active", s.id === id));

// eye icon
root.querySelectorAll(".eye").forEach(eye => {
    eye.innerHTML = '<svg viewBox="0 0 24 24"><g class="closed"><path d="M3 10q9 9 18 0M6 14l-2 3M12 15.5V19M18 14l2 3"/></g>' +
        '<g class="open"><path d="M2 13q10-11 20 0q-10 11-20 0ZM12 4v3M5 6l2 2.5M19 6l-2 2.5"/><circle cx="12" cy="13" r="2.5"/></g></svg>';
    eye.setAttribute("aria-label", "Show password");
    eye.onclick = () => {
        const input = eye.parentElement.querySelector("input");
        const seen = input.type === "password";
        input.type = seen ? "text" : "password";
        eye.classList.toggle("seen", seen);
        eye.setAttribute("aria-label", seen ? "Hide password" : "Show password");
    };
});

    const remembered = localStorage.getItem("username") || "";
    $("displayName").textContent = remembered || "User";
    $("userBox").style.display = remembered ? "none" : "";

    // the name is remembered; tap it to use another account
    $("displayName").onclick = () => {
        $("displayName").textContent = "User";
        $("userBox").style.display = "";
    };

    async function account(action, username, password) {
        if (!navigator.onLine) throw new Error("Connect to the internet first.");
        const response = await fetch(GOOGLE_SCRIPT_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action, username, password }),
            signal: AbortSignal.timeout(90000)
        });
        const result = await response.json();
        if (!result.success) throw new Error(result.message);
        localStorage.setItem("session", JSON.stringify(result.session));
        localStorage.setItem("username", result.session.name);
        location.reload();
    }

    const ready = () => $("newUser").value.trim().length >= 3 && $("newPass").value.length >= 6;
    $("signupForm").oninput = () => {
        $("signupButton").classList.toggle("ready", ready());
        $("signupMessage").textContent = "";
    };
    $("signupForm").onsubmit = async event => {
        event.preventDefault();
        const message = $("signupMessage"), button = $("signupButton");
        const fail = text => {
            message.textContent = text;
            button.classList.remove("shake");
            void button.offsetWidth;
            button.classList.add("shake");
        };
        if (!ready()) return fail("Username: 3 or more letters. Password: 6 or more.");
        button.disabled = true;
        message.textContent = "Creating your sheet, please wait...";
        try { await account("signup", $("newUser").value.trim(), $("newPass").value); }
        catch (error) { fail(error.message); button.disabled = false; }
    };

    $("loginPass").oninput = () => {
        $("loginButton").classList.toggle("show", $("loginPass").value !== "");
        $("loginMessage").textContent = "";
    };
    $("loginForm").onsubmit = async event => {
        event.preventDefault();
        const name = $("userBox").style.display === "none" ? remembered : $("loginUser").value.trim();
        const message = $("loginMessage");
        if (!name) return message.textContent = "Enter your username.";
        if (!$("loginPass").value) return;
        $("loginButton").disabled = true;
        message.textContent = "Logging in...";
        try { await account("login", name, $("loginPass").value); }
        catch (error) { message.textContent = error.message; $("loginButton").disabled = false; }
    };

    $("forgot").onclick = async () => {
        const name = $("userBox").style.display === "none" ? remembered : $("loginUser").value.trim();
        if (!name) return $("loginMessage").textContent = "Enter your username first.";
        try {
            await fetch(GOOGLE_SCRIPT_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify({ action: "forgot", username: name }) });
            $("loginMessage").textContent = "Request sent. Contact the admin for your reset link.";
        } catch (error) { $("loginMessage").textContent = "Connect to the internet first."; }
    };
    root.querySelector(".help").onclick = () => $("loginMessage").textContent = "New here? Tap Create account.";
    $("create").onclick = () => show("signupScreen");
    $("toLogin").onclick = () => show("loginScreen");
})();
