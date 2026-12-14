// Supabase připojení. Publishable klíč je veřejný (data chrání RLS pravidla v databázi:
// veřejnost může tabulky jen číst). Když jsou hodnoty prázdné, web jede z js/snapshot.json.
window.CP77_CONFIG = {
  supabaseUrl: "https://tllsgoblmrxznhdvnfdg.supabase.co",
  supabaseKey: "sb_publishable_aGu8Mjjp38_iDgN2iSZlkQ_u9MeSUlF",
  // veřejný VAPID klíč pro push notifikace (soukromý je jen v databázi, sync_state vapid)
  vapidPublic: "BB1tieFXXzOgmScc2xvrK7TqH-V4D85stsGItowFNaoQpa35-lUE6smzBscZW6AMZD5PJ1h-0u2JOoeeFcU3aoc",
};
