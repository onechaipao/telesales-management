// Supabase (PostgREST) returns at most 1,000 rows per request by default — a month of
// roster for 34 people is already more than that. fetchAll() pages through any query
// (table select or set-returning RPC) until everything has been read.
// `make` must build a NEW query each call, with a stable order.
export async function fetchAll(make, size = 1000) {
  let all = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await make().range(from, from + size - 1);
    if (error) return { data: null, error };
    all = all.concat(data || []);
    if (!data || data.length < size) break;
  }
  return { data: all, error: null };
}
