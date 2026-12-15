// src/app/capabilities.js — Tự động phát hiện khả năng schema trên Supabase (tương thích mượt cả v1 lẫn 05a/05b/06).

const flags = {
  schema05b: null,       // null = chưa kiểm tra, true = đã có 05b, false = đang ở v1 (01-04)
  enum05a: null,         // summary / artifact
  ext06Favorites: null,  // toggle_favorite / my_favorites
  ext06ClassInvite: null,// join_class_by_code / request_join_class
  ext06ViewHistory: null,// my_view_history
  ext06ClassSubjects: null, // class_subjects + set_subject_classes / set_class_subjects
};

export function isMissingSchemaError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  if (['42883', '42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code)) {
    return true;
  }
  return (
    msg.includes('does not exist') ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('invalid input value for enum')
  );
}

let schema05bProbePromise = null;

export async function probeSchema05b(sb) {
  if (flags.schema05b !== null) return flags.schema05b;
  if (!sb) return false;
  if (!schema05bProbePromise) {
    schema05bProbePromise = sb
      .rpc('my_scopes')
      .then(({ error }) => {
        if (error && isMissingSchemaError(error)) {
          flags.schema05b = false;
          return false;
        }
        flags.schema05b = true;
        return true;
      })
      .finally(() => {
        schema05bProbePromise = null;
      });
  }
  return schema05bProbePromise;
}

export function getCapabilities() {
  return { ...flags };
}

export function setCapability(key, val) {
  if (key in flags) flags[key] = Boolean(val);
}
