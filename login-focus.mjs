const login = document.getElementById('login-view');
const token = document.getElementById('token');
const connect = document.getElementById('connect-button');
const isAutofilled = () => token.matches(':is(:autofill, :-webkit-autofill)');
let typed = false;

function focusLogin() {
  if (login.hidden || token.disabled || connect.disabled) return;
  const active = document.activeElement;
  if (active !== document.body && active !== token) return;
  const target = isAutofilled() || (!typed && token.value.trim()) ? connect : token;
  if (active !== target) target.focus({ preventScroll: true });
}

token.addEventListener('beforeinput', event => { if (event.isTrusted && event.cancelable) typed = true; });
token.addEventListener('input', focusLogin);

token.addEventListener('animationstart', event => {
  if (event.animationName === 'login-token-autofill') focusLogin();
});

// After a rejected connection, the form is enabled again for a new attempt.
new MutationObserver(() => {
  if (token.disabled) return;
  typed = false;
  focusLogin();
}).observe(token, { attributeFilter: ['disabled'] });

window.addEventListener('pageshow', focusLogin);
focusLogin();
