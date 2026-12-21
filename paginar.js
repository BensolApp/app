// Lectura completa: el servidor corta en 1.000 filas SIN error, aunque se pidan 10.000.
// q: () => consulta nueva de supabase-js con orden estable (el último .order por una clave única) y sin .limit()/.range().
export async function leerTodo(q, paso = 1000) {
  const todo = [];
  for (let d = 0; ; d += paso) {
    const { data, error } = await q().range(d, d + paso - 1);
    if (error) throw error;
    todo.push(...data);
    if (data.length < paso) return todo;
  }
}
