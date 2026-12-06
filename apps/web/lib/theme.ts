/** Runs inline in <head> before first paint so a saved light/dark choice never flashes the other theme. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;
