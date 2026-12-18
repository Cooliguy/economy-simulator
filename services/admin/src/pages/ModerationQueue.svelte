<script lang="ts">
	import { onMount } from "svelte";
	import Main from "../components/templates/Main.svelte";
	import request from "../lib/request";

	// Retro Economy: Redux - automated systems (anti-cheat, text filter) never ban. They flag accounts here for a human.
	type Status = "Pending" | "Dismissed" | "Actioned";
	interface Flag {
		id: number;
		userId: number;
		username: string | null;
		source: "TextFilter" | "AntiCheat" | "UserReport" | "Other";
		reason: string;
		details: string | null;
		status: Status;
		reviewerUsername: string | null;
		reviewNote: string | null;
		createdAt: string;
		reviewedAt: string | null;
	}

	let filter: Status = "Pending";
	let flags: Flag[] = [];
	let offset = 0;
	const limit = 50;
	let loading = false;
	let errorMessage: string | undefined;
	let successMessage: string | undefined;
	let notes: Record<number, string> = {};

	let testText = "";
	let testResult: any;

	const sourceLabel = (s: Flag["source"]) =>
		({ TextFilter: "Text filter", AntiCheat: "Anti-cheat", UserReport: "User report", Other: "Other" }[s] || s);

	const load = () => {
		loading = true;
		errorMessage = undefined;
		request
			.get<Flag[]>(`/moderation/flags?status=${filter}&limit=${limit}&offset=${offset}`)
			.then((d) => (flags = d.data))
			.catch((e) => (errorMessage = e.message))
			.finally(() => (loading = false));
	};

	const review = (flag: Flag, status: "Dismissed" | "Actioned") => {
		loading = true;
		errorMessage = undefined;
		request
			.post(`/moderation/flags/${flag.id}/review`, { status, note: notes[flag.id] || null })
			.then(() => {
				successMessage = `Flag #${flag.id} marked as ${status.toLowerCase()}.`;
				load();
			})
			.catch((e) => {
				errorMessage = e.message;
				loading = false;
			});
	};

	const testFilter = () => {
		request
			.post("/moderation/filter/test", { text: testText })
			.then((d) => (testResult = d.data))
			.catch((e) => (errorMessage = e.message));
	};

	const reloadFilter = () => {
		request
			.post("/moderation/filter/reload", {})
			.then((d) => (successMessage = `Filter reloaded (${d.data.terms} terms).`))
			.catch((e) => (errorMessage = e.message));
	};

	onMount(load);
</script>

<style>
	p.err {
		color: red;
	}
	p.ok {
		color: green;
	}
</style>

<svelte:head>
	<title>Moderation Review Queue</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Moderation Review Queue</h1>
			<p>The anti-cheat and the text filter never ban anyone automatically. They flag accounts here instead. Look at the account, then <strong>ban it from the user page</strong> if it deserves one and mark the flag as actioned, or dismiss it.</p>
			{#if errorMessage}<p class="err">{errorMessage}</p>{/if}
			{#if successMessage}<p class="ok">{successMessage}</p>{/if}
			<label for="flag-filter">Show</label>
			<select id="flag-filter" class="form-control mb-3" bind:value={filter} on:change={() => { offset = 0; load(); }} disabled={loading}>
				<option value="Pending">Pending</option>
				<option value="Actioned">Actioned</option>
				<option value="Dismissed">Dismissed</option>
			</select>
		</div>

		<div class="col-12">
			<table class="table">
				<thead>
					<tr><th>User</th><th>Source</th><th>Reason</th><th>Details</th><th>Created</th><th></th></tr>
				</thead>
				<tbody>
					{#each flags as flag (flag.id)}
						<tr>
							<td><a href={`/admin/manage-user/${flag.userId}`}>{flag.username || flag.userId}</a></td>
							<td>{sourceLabel(flag.source)}</td>
							<td>{flag.reason}</td>
							<td><small>{flag.details || ""}</small></td>
							<td>{new Date(flag.createdAt).toLocaleString()}</td>
							<td>
								{#if flag.status === "Pending"}
									<input class="form-control form-control-sm mb-1" placeholder="Note (optional)" maxlength="1024" bind:value={notes[flag.id]} disabled={loading} />
									<button class="btn btn-sm btn-danger" on:click={() => review(flag, "Actioned")} disabled={loading}>Actioned</button>
									<button class="btn btn-sm btn-secondary" on:click={() => review(flag, "Dismissed")} disabled={loading}>Dismiss</button>
								{:else}
									<small>{flag.status} by {flag.reviewerUsername || "unknown"}{flag.reviewNote ? ": " + flag.reviewNote : ""}</small>
								{/if}
							</td>
						</tr>
					{/each}
					{#if flags.length === 0 && !loading}
						<tr><td colspan="6">Nothing to review.</td></tr>
					{/if}
				</tbody>
			</table>
			<button class="btn btn-outline-secondary" disabled={loading || offset === 0} on:click={() => { offset = Math.max(0, offset - limit); load(); }}>Previous</button>
			<button class="btn btn-outline-secondary" disabled={loading || flags.length < limit} on:click={() => { offset += limit; load(); }}>Next</button>
		</div>

		<div class="col-12 mt-4">
			<h3>Text filter</h3>
			<p>The word list lives in <code>text-filter.json</code> (Directories:JsonData, or Moderation:FilterListPath). Edit it, then reload. A broken file keeps the old list active.</p>
			<div class="input-group mb-2">
				<input class="form-control" placeholder="Test a word, name or sentence" bind:value={testText} />
				<button class="btn btn-primary" on:click={testFilter}>Test</button>
				<button class="btn btn-outline-primary" on:click={reloadFilter}>Reload filter</button>
			</div>
			{#if testResult}
				<ul>
					<li>As text: {testResult.text.allowed ? "allowed" : `blocked (${testResult.text.category}: ${testResult.text.matched})`}</li>
					<li>As a username: {testResult.username.allowed ? "allowed" : `blocked (${testResult.username.category}: ${testResult.username.matched})`}</li>
					<li>Chat would show: <code>{testResult.censored}</code></li>
				</ul>
			{/if}
		</div>
	</div>
</Main>
