use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection};

pub type DbPool = Pool<SqliteConnectionManager>;

pub fn init_db(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            source TEXT,
            source_type TEXT,
            tags TEXT DEFAULT '[]',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_archived INTEGER DEFAULT 0,
            is_pinned INTEGER DEFAULT 0,
            deleted_at DATETIME,
            review_count INTEGER DEFAULT 0,
            next_review_at DATETIME,
            last_reviewed_at DATETIME,
            parent_note_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
            \"order\" INTEGER DEFAULT 0,
            is_public INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            target_note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            relationship_type TEXT,
            strength REAL DEFAULT 0.0,
            ai_explanation TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS collections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS collection_notes (
            collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
            note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            PRIMARY KEY (collection_id, note_id)
        );

        CREATE TABLE IF NOT EXISTS core_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            text TEXT NOT NULL,
            is_done INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS flashcards (
            id TEXT PRIMARY KEY,
            note_id TEXT NOT NULL,
            question TEXT NOT NULL,
            answer TEXT NOT NULL,
            ease_factor REAL DEFAULT 2.5,
            interval INTEGER DEFAULT 1,
            repetitions INTEGER DEFAULT 0,
            next_review_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_reviewed_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            recall_history TEXT DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS ix_flashcards_note_id ON flashcards(note_id);

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            note_id TEXT REFERENCES notes(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY,
            note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            filename TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            storage_path TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS insights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            insight_type TEXT NOT NULL,
            content TEXT NOT NULL,
            related_note_ids TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_dismissed INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS note_versions (
            id TEXT PRIMARY KEY,
            note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            tags TEXT,
            version_number INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT,
            title_template TEXT,
            content_template TEXT NOT NULL,
            icon TEXT DEFAULT '📝',
            is_builtin INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'user',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS user_activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            notes_captured INTEGER DEFAULT 0,
            notes_reviewed INTEGER DEFAULT 0,
            notes_connected INTEGER DEFAULT 0,
            minutes_active INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS ix_user_activity_date ON user_activity(date);

        CREATE TABLE IF NOT EXISTS user_preferences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            key TEXT UNIQUE NOT NULL,
            value TEXT NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS ix_user_preferences_key ON user_preferences(key);

        CREATE TABLE IF NOT EXISTS milestones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            milestone_type TEXT NOT NULL,
            achieved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_seen INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS webhook_calls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hook_id TEXT NOT NULL,
            note_id TEXT,
            payload_size INTEGER DEFAULT 0,
            called_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS ix_webhook_calls_hook ON webhook_calls(hook_id);

        -- Pure-Rust SQLite vector store (replaces ChromaDB)
        CREATE TABLE IF NOT EXISTS note_embeddings (
            note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
            embedding BLOB NOT NULL,
            dim INTEGER NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        -- FTS5 full-text search + triggers
        CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(id UNINDEXED, title, content, tags);

        INSERT INTO notes_fts(id, title, content, tags)
        SELECT id, title, content, tags FROM notes
        WHERE id NOT IN (SELECT id FROM notes_fts);

        CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
            INSERT INTO notes_fts(id, title, content, tags) VALUES (new.id, new.title, new.content, new.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
            DELETE FROM notes_fts WHERE id = old.id;
        END;

        CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
            DELETE FROM notes_fts WHERE id = old.id;
            INSERT INTO notes_fts(id, title, content, tags) VALUES (new.id, new.title, new.content, new.tags);
        END;
        ",
    )?;

    seed_builtin_templates(conn)?;
    Ok(())
}

fn seed_builtin_templates(conn: &Connection) -> rusqlite::Result<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM templates", [], |r| r.get(0))?;
    if count > 0 {
        return Ok(());
    }

    let builtins = [
        (
            "Meeting Notes",
            "Structured meeting agenda, notes, and action items",
            "Meeting: {{topic}}",
            "## Attendees\n- \n\n## Agenda\n1. \n\n## Key Decisions\n- \n\n## Action Items\n- [ ] ",
            "🤝",
        ),
        (
            "Daily Reflection",
            "Quick daily gratitude, focus, and wins",
            "Daily Log: {{date}}",
            "## Top Priority\n- \n\n## Notes & Ideas\n\n\n## Wins\n- ",
            "☀️",
        ),
        (
            "Book / Article Summary",
            "Capture key takeaways and quotes from reading",
            "Summary: {{topic}}",
            "## Source\n\n## Core Thesis\n\n## Key Takeaways\n- \n\n## Quotes\n> ",
            "📚",
        ),
    ];

    for (name, desc, title_tpl, content_tpl, icon) in builtins {
        conn.execute(
            "INSERT INTO templates (name, description, title_template, content_template, icon, is_builtin)
             VALUES (?1, ?2, ?3, ?4, ?5, 1)",
            params![name, desc, title_tpl, content_tpl, icon],
        )?;
    }

    Ok(())
}

pub fn f32_slice_to_bytes(vec: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vec.len() * 4);
    for &f in vec {
        out.extend_from_slice(&f.to_le_bytes());
    }
    out
}

pub fn bytes_to_f32_vec(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect()
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut norm_a = 0.0f32;
    let mut norm_b = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += x * y;
        norm_a += x * x;
        norm_b += y * y;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom == 0.0 {
        0.0
    } else {
        dot / denom
    }
}

pub fn upsert_note_embedding(
    conn: &Connection,
    note_id: &str,
    embedding: &[f32],
) -> rusqlite::Result<()> {
    let blob = f32_slice_to_bytes(embedding);
    let dim = embedding.len() as i64;
    conn.execute(
        "INSERT INTO note_embeddings (note_id, embedding, dim, updated_at)
         VALUES (?1, ?2, ?3, CURRENT_TIMESTAMP)
         ON CONFLICT(note_id) DO UPDATE SET embedding = excluded.embedding, dim = excluded.dim, updated_at = CURRENT_TIMESTAMP",
        params![note_id, blob, dim],
    )?;
    Ok(())
}

pub fn search_similar_notes(
    conn: &Connection,
    query_vec: &[f32],
    limit: usize,
) -> rusqlite::Result<Vec<(String, f32)>> {
    let mut stmt = conn.prepare(
        "SELECT e.note_id, e.embedding
         FROM note_embeddings e
         JOIN notes n ON n.id = e.note_id
         WHERE n.is_archived = 0 AND n.deleted_at IS NULL",
    )?;

    let mut scored: Vec<(String, f32)> = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let blob: Vec<u8> = row.get(1)?;
            Ok((id, blob))
        })?
        .filter_map(|r| r.ok())
        .map(|(id, blob)| {
            let vec = bytes_to_f32_vec(&blob);
            let sim = cosine_similarity(query_vec, &vec);
            (id, sim)
        })
        .collect();

    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    scored.truncate(limit);
    Ok(scored)
}
