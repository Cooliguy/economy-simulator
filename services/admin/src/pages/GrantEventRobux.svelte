<script lang="ts">
	import { onMount } from "svelte";
	import Main from "../components/templates/Main.svelte";
	import request from "../lib/request";

	// Retro Economy: Redux - Robux are only ever awarded here (events, tournaments, seasonal events).
	type Target = 1 | 2 | 3; // Users, InGame, OnlineRecently

	interface LogEntry {
		batchId: string;
		eventName: string;
		reason: string;
		actorUserId: number;
		actorUsername: string | null;
		amountEach: number;
		recipientCount: number;
		totalAmount: number;
		createdAt: string;
	}

	let target: Target = 1;
	let recipientsText = "";
	let placeId = "";
	let onlineWithinMinutes = "15";
	let amount = "";
	let eventName = "";
	let reason = "";

	let disabled = false;
	let errorMessage: string | undefined;
	let successMessage: string | undefined;
	let preview: { recipientCount: number; totalRobux: number; maxRecipients: number; maxAmount: number; sample: { userId: number; username: string }[] } | undefined;
	let confirming = false;
	let log: LogEntry[] = [];
	let batchDetails: Record<string, { userId: number; username: string; amount: number }[]> = {};

	const buildRequest = () => {
		const ids: number[] = [];
		const names: string[] = [];
		for (const raw of recipientsText.split(/[\s,]+/)) {
			const v = raw.trim();
			if (!v) continue;
			if (/^\d+$/.test(v)) ids.push(parseInt(v, 10));
			else names.push(v);
		}
		return {
			target,
			userIds: target === 1 ? ids : null,
			usernames: target === 1 ? names : null,
			placeId: target === 2 && placeId.trim() ? parseInt(placeId, 10) : null,
			onlineWithinMinutes: target === 3 ? parseInt(onlineWithinMinutes, 10) : null,
			amount: parseInt(amount, 10) || 0,
			eventName: eventName.trim(),
			reason: reason.trim(),
		};
	};

	const loadLog = () => {
		request.get<LogEntry[]>("/events/grant-robux/log?limit=50").then((d) => (log = d.data)).catch(() => {});
	};
	onMount(loadLog);

	const doPreview = () => {
		errorMessage = undefined;
		successMessage = undefined;
		confirming = false;
		const body = buildRequest();
		if (!body.eventName || !body.reason) {
			errorMessage = "Event name and reason are required.";
			return;
		}
		if (body.amount <= 0) {
			errorMessage = "Enter a Rebux amount greater than zero.";
			return;
		}
		disabled = true;
		request
			.post("/events/grant-robux/preview", body)
			.then((d) => {
				preview = d.data;
				if (preview.recipientCount === 0) errorMessage = "No players matched.";
				else if (preview.recipientCount > preview.maxRecipients) errorMessage = `Too many recipients (${preview.recipientCount}). The limit per grant is ${preview.maxRecipients}.`;
				else if (body.amount > preview.maxAmount) errorMessage = `The most Rebux per player in one grant is ${preview.maxAmount}.`;
				else confirming = true;
			})
			.catch((e) => (errorMessage = e.message))
			.finally(() => (disabled = false));
	};

	const doGrant = () => {
		disabled = true;
		errorMessage = undefined;
		request
			.post("/events/grant-robux", buildRequest())
			.then((d) => {
				const skipped = d.data.skippedUserIds?.length || 0;
				successMessage = `Granted ${d.data.amountEach} Rebux to ${d.data.userIds.length} player(s) (${d.data.totalAmount} total).` + (skipped ? ` Skipped ${skipped} inactive/banned account(s).` : "");
				confirming = false;
				preview = undefined;
				loadLog();
			})
			.catch((e) => (errorMessage = e.message))
			.finally(() => (disabled = false));
	};

	const toggleBatch = (batchId: string) => {
		if (batchDetails[batchId]) {
			delete batchDetails[batchId];
			batchDetails = batchDetails;
			return;
		}
		request.get("/events/grant-robux/log/" + batchId).then((d) => (batchDetails = { ...batchDetails, [batchId]: d.data }));
	};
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
	<title>Grant Event Rebux</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Grant Event Rebux</h1>
			<p>Rebux are a rare, event-only currency in Retro Economy: Redux. Use this tool for tournaments, seasonal events and special occasions. Every grant is recorded in the audit log below.</p>
			{#if errorMessage}<p class="err">{errorMessage}</p>{/if}
			{#if successMessage}<p class="ok">{successMessage}</p>{/if}
		</div>

		<div class="col-12 col-lg-6">
			<label for="event-name">Event name</label>
			<input id="event-name" class="form-control" maxlength="100" placeholder="Winter Tournament 2026" bind:value={eventName} {disabled} />
		</div>
		<div class="col-12 col-lg-6">
			<label for="event-amount">Rebux per player</label>
			<input id="event-amount" class="form-control" type="number" min="1" bind:value={amount} {disabled} />
		</div>
		<div class="col-12 mt-2">
			<label for="event-reason">Reason</label>
			<input id="event-reason" class="form-control" maxlength="500" placeholder="1st place in the bracket" bind:value={reason} {disabled} />
		</div>

		<div class="col-12 mt-3">
			<label for="event-target">Recipients</label>
			<select id="event-target" class="form-control" bind:value={target} {disabled}>
				<option value={1}>Specific players</option>
				<option value={2}>Everyone currently in a game</option>
				<option value={3}>Everyone active on the site recently</option>
			</select>
		</div>
		{#if target === 1}
			<div class="col-12 mt-2">
				<label for="event-users">User IDs and/or usernames (separated by commas, spaces or new lines)</label>
				<textarea id="event-users" class="form-control" rows="4" bind:value={recipientsText} {disabled}></textarea>
			</div>
		{:else if target === 2}
			<div class="col-12 mt-2">
				<label for="event-place">Place ID (leave empty for every game)</label>
				<input id="event-place" class="form-control" type="number" bind:value={placeId} {disabled} />
			</div>
		{:else}
			<div class="col-12 mt-2">
				<label for="event-online">Active within the last N minutes (1-1440)</label>
				<input id="event-online" class="form-control" type="number" min="1" max="1440" bind:value={onlineWithinMinutes} {disabled} />
			</div>
		{/if}

		<div class="col-12 mt-3">
			<button class="btn btn-primary" {disabled} on:click|preventDefault={doPreview}>Preview recipients</button>
		</div>

		{#if preview && preview.recipientCount > 0}
			<div class="col-12 mt-3">
				<p><strong>{preview.recipientCount}</strong> player(s) will receive <strong>{amount}</strong> Robux each ({preview.totalRobux} Robux total).</p>
				<p class="mb-1">First {preview.sample.length}:</p>
				<p>{preview.sample.map((c) => c.username).join(", ")}</p>
				{#if confirming}
					<button class="btn btn-success" {disabled} on:click|preventDefault={doGrant}>Confirm and grant Rebux</button>
					<button class="btn btn-secondary ms-2" {disabled} on:click|preventDefault={() => (confirming = false)}>Cancel</button>
				{/if}
			</div>
		{/if}

		<div class="col-12 mt-4">
			<hr />
			<h3>Audit log</h3>
			<table class="table">
				<thead>
					<tr><th>Date</th><th>Event</th><th>Reason</th><th>Staff</th><th>Each</th><th>Players</th><th>Total</th><th></th></tr>
				</thead>
				<tbody>
					{#each log as entry (entry.batchId)}
						<tr>
							<td>{new Date(entry.createdAt).toLocaleString()}</td>
							<td>{entry.eventName}</td>
							<td>{entry.reason}</td>
							<td><a href={"/admin/manage-user/" + entry.actorUserId}>{entry.actorUsername || entry.actorUserId}</a></td>
							<td>{entry.amountEach}</td>
							<td>{entry.recipientCount}</td>
							<td>{entry.totalAmount}</td>
							<td><button class="btn btn-sm btn-outline-secondary" on:click|preventDefault={() => toggleBatch(entry.batchId)}>{batchDetails[entry.batchId] ? "Hide" : "Recipients"}</button></td>
						</tr>
						{#if batchDetails[entry.batchId]}
							<tr>
								<td colspan="8">
									{batchDetails[entry.batchId].map((c) => `${c.username || c.userId}`).join(", ")}
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	</div>
</Main>
