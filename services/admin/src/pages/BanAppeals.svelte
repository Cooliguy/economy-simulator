<script lang="ts">
	import { onMount } from "svelte";
	import Main from "../components/templates/Main.svelte";
	import request from "../lib/request";

	// Retro Economy: Redux - ban appeals. Accepting an appeal unbans the user (logged as an unban by you).
	type Status = "Pending" | "Accepted" | "Denied";
	interface Appeal {
		id: number;
		userId: number;
		username: string | null;
		banReason: string | null;
		message: string;
		status: Status;
		reviewerUsername: string | null;
		staffResponse: string | null;
		createdAt: string;
		reviewedAt: string | null;
	}

	let filter: Status = "Pending";
	let appeals: Appeal[] = [];
	let offset = 0;
	const limit = 25;
	let loading = false;
	let errorMessage: string | undefined;
	let successMessage: string | undefined;
	let responses: Record<number, string> = {};

	const load = () => {
		loading = true;
		errorMessage = undefined;
		request
			.get<Appeal[]>(`/appeals?status=${filter}&limit=${limit}&offset=${offset}`)
			.then((d) => (appeals = d.data))
			.catch((e) => (errorMessage = e.message))
			.finally(() => (loading = false));
	};

	const review = (appeal: Appeal, accept: boolean) => {
		const response = (responses[appeal.id] || "").trim();
		if (!response) {
			errorMessage = "Write a reply for the user first. They will see it on their ban page.";
			return;
		}
		const verb = accept ? "ACCEPT and unban" : "DENY";
		if (!confirm(`${verb} the appeal from ${appeal.username || appeal.userId}?`)) return;
		loading = true;
		errorMessage = undefined;
		request
			.post(`/appeals/${appeal.id}/review`, { accept, response })
			.then(() => {
				successMessage = accept ? `${appeal.username} was unbanned.` : `Appeal from ${appeal.username} denied.`;
				load();
			})
			.catch((e) => {
				errorMessage = e.message;
				loading = false;
			});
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
	.appeal-message {
		white-space: pre-wrap;
	}
</style>

<svelte:head>
	<title>Ban Appeals</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Ban Appeals</h1>
			<p>Banned players can appeal from their ban page. Read the ban reason, check the account, then accept (unban) or deny. Your reply is shown to the player. A denied player can appeal the same ban again after 7 days.</p>
			{#if errorMessage}<p class="err">{errorMessage}</p>{/if}
			{#if successMessage}<p class="ok">{successMessage}</p>{/if}
			<label for="appeal-filter">Show</label>
			<select id="appeal-filter" class="form-control mb-3" bind:value={filter} on:change={() => { offset = 0; load(); }} disabled={loading}>
				<option value="Pending">Waiting for review (oldest first)</option>
				<option value="Accepted">Accepted</option>
				<option value="Denied">Denied</option>
			</select>
		</div>

		{#if appeals.length === 0 && !loading}
			<div class="col-12"><p>No appeals here.</p></div>
		{/if}

		{#each appeals as appeal (appeal.id)}
			<div class="col-12">
				<div class="card card-body mb-3">
					<h5>
						<a href={`/admin/manage-user/${appeal.userId}`}>{appeal.username || "User " + appeal.userId}</a>
						<small class="text-muted"> - appeal #{appeal.id}, {new Date(appeal.createdAt).toLocaleString()}</small>
					</h5>
					<p class="mb-1"><strong>Ban reason:</strong> {appeal.banReason || "(none recorded)"}</p>
					<p class="appeal-message">{appeal.message}</p>
					{#if appeal.status === "Pending"}
						<label for={`appeal-response-${appeal.id}`}>Reply to the player</label>
						<textarea id={`appeal-response-${appeal.id}`} class="form-control mb-2" rows="3" maxlength="2000" bind:value={responses[appeal.id]} disabled={loading}></textarea>
						<div>
							<button class="btn btn-success" on:click={() => review(appeal, true)} disabled={loading}>Accept &amp; unban</button>
							<button class="btn btn-danger" on:click={() => review(appeal, false)} disabled={loading}>Deny</button>
						</div>
					{:else}
						<p class="mb-0"><strong>{appeal.status}</strong> by {appeal.reviewerUsername || "unknown"}{appeal.reviewedAt ? " on " + new Date(appeal.reviewedAt).toLocaleString() : ""}</p>
						{#if appeal.staffResponse}<p class="appeal-message mb-0"><strong>Reply:</strong> {appeal.staffResponse}</p>{/if}
					{/if}
				</div>
			</div>
		{/each}

		<div class="col-12">
			<button class="btn btn-outline-secondary" disabled={loading || offset === 0} on:click={() => { offset = Math.max(0, offset - limit); load(); }}>Previous</button>
			<button class="btn btn-outline-secondary" disabled={loading || appeals.length < limit} on:click={() => { offset += limit; load(); }}>Next</button>
		</div>
	</div>
</Main>
