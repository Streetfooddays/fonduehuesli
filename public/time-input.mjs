// Text fields avoid the browser/OS-dependent AM/PM presentation of type=time.
// Keep the stored value HH:MM and permit all internal arrival minutes.
export const swissTimeAttributes='type="text" lang="de-CH" dir="ltr" placeholder="HH:MM" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" title="Uhrzeit im 24-Stunden-Format, zum Beispiel 18:30" autocomplete="off" data-swiss-time';
export function validSwissTime(value){return value===''||/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);}
