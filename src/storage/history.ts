const utf8 = new TextEncoder();
const decoder = new TextDecoder();
interface Sealed {
	iv: Uint8Array<ArrayBuffer>;
	bytes: ArrayBuffer;
}
interface Account {
	salt: Uint8Array<ArrayBuffer>;
	proof: Sealed;
}
export interface HistorySession {
	db: IDBDatabase;
	account: string;
	key: CryptoKey;
}
export interface HistoryItem {
	id: string;
	name: string;
	date: string;
	source: string;
}

function read<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
function committed(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
}
async function seal(
	key: CryptoKey,
	purpose: string,
	bytes: BufferSource,
): Promise<Sealed> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	return {
		iv,
		bytes: await crypto.subtle.encrypt(
			{ name: "AES-GCM", iv, additionalData: utf8.encode(purpose) },
			key,
			bytes,
		),
	};
}
function unseal(key: CryptoKey, purpose: string, record: Sealed) {
	return crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: record.iv, additionalData: utf8.encode(purpose) },
		key,
		record.bytes,
	);
}
export async function unlockHistory(
	name: string,
	password: string,
	create: boolean,
): Promise<HistorySession> {
	const account = name.trim().normalize("NFC").toLowerCase();
	if (!account || account.length > 100 || (create && password.length < 12))
		throw Error("credentials");
	const hash = await crypto.subtle.digest("SHA-256", utf8.encode(account));
	const namespace = Array.from(new Uint8Array(hash), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
	const open = indexedDB.open("kndataflow-history-v1-" + namespace, 1);
	open.onupgradeneeded = () => {
		for (const store of ["account", "entries", "files"])
			open.result.createObjectStore(store);
	};
	const db = await read(open);
	try {
		const existing = await read<Account | undefined>(
			db.transaction("account").objectStore("account").get(1),
		);
		if (create === Boolean(existing)) throw Error("credentials");
		const salt = existing?.salt ?? crypto.getRandomValues(new Uint8Array(16));
		const material = await crypto.subtle.importKey(
			"raw",
			utf8.encode(password),
			"PBKDF2",
			false,
			["deriveKey"],
		);
		const key = await crypto.subtle.deriveKey(
			{ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
			material,
			{ name: "AES-GCM", length: 256 },
			false,
			["encrypt", "decrypt"],
		);
		const purpose = "account:" + namespace;
		if (existing) {
			await unseal(key, purpose, existing.proof);
		} else {
			const proof = await seal(key, purpose, utf8.encode("v1"));
			const tx = db.transaction("account", "readwrite");
			tx.objectStore("account").add({ salt, proof }, 1);
			await committed(tx);
		}
		return { db, account, key };
	} catch (error) {
		db.close();
		throw error;
	}
}
export async function rememberExport(
	session: HistorySession,
	name: string,
	source: string,
	bytes: Uint8Array<ArrayBuffer>,
) {
	const id = crypto.randomUUID();
	const item: HistoryItem = {
		id,
		name,
		source,
		date: new Date().toISOString(),
	};
	const [entry, file] = await Promise.all([
		seal(session.key, "entry:" + id, utf8.encode(JSON.stringify(item))),
		seal(session.key, "file:" + id, bytes),
	]);
	const tx = session.db.transaction(["entries", "files"], "readwrite");
	tx.objectStore("entries").add(entry, id);
	tx.objectStore("files").add(file, id);
	await committed(tx);
}
export async function historyItems(
	session: HistorySession,
): Promise<HistoryItem[]> {
	const store = session.db.transaction("entries").objectStore("entries");
	const [ids, records] = await Promise.all([
		read(store.getAllKeys()),
		read<Sealed[]>(store.getAll()),
	]);
	const items = await Promise.all(
		records.map(
			async (r, i) =>
				JSON.parse(
					decoder.decode(await unseal(session.key, "entry:" + ids[i], r)),
				) as HistoryItem,
		),
	);
	return items.sort((a, b) => b.date.localeCompare(a.date));
}
export async function historyFile(session: HistorySession, id: string) {
	const record = await read<Sealed>(
		session.db.transaction("files").objectStore("files").get(id),
	);
	return new Blob([await unseal(session.key, "file:" + id, record)]);
}
