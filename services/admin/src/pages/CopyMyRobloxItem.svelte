<script lang="ts">
	import { link } from "svelte-routing";
	import { onMount } from "svelte";
	import Main from "../components/templates/Main.svelte";
	import Permission from "../components/Permission.svelte";
	import request from "../lib/request";

	let creators = "";
	let hasApiKey = false;
	let canEdit = false;
	let apiKey = "";
	let settingsMessage: string | undefined;
	let settingsError: string | undefined;

	let item = "";
	let priceTix = "";
	let priceRebux = "";
	let isForSale = true;
	let force = false;
	let disabled = false;
	let errorMessage: string | undefined;
	let created: { assetId: number; name: string; type: string } | undefined;

	onMount(async () => {
		try {
			const result = await request.get("/roblox-import/settings");
			creators = result.data.creators;
			hasApiKey = result.data.hasApiKey;
			canEdit = result.data.canEdit;
		} catch (e) {
			settingsError = e.message;
		}
	});

	async function saveSettings(removeKey = false) {
		settingsMessage = undefined;
		settingsError = undefined;
		try {
			const result = await request.post("/roblox-import/settings", {
				creators,
				apiKey: removeKey ? "" : apiKey.trim() ? apiKey.trim() : null,
			});
			creators = result.data.creators;
			hasApiKey = result.data.hasApiKey;
			apiKey = "";
			settingsMessage = "Saved.";
		} catch (e) {
			settingsError = e.message;
		}
	}

	async function copyItem() {
		if (disabled) return;
		disabled = true;
		errorMessage = undefined;
		created = undefined;
		try {
			const body: Record<string, unknown> = { item, isForSale, force };
			if (priceTix.trim()) body.priceTickets = parseInt(priceTix, 10);
			if (priceRebux.trim()) body.price = parseInt(priceRebux, 10);
			const result = await request.post("/roblox-import/item", body);
			created = result.data;
			item = "";
			force = false;
		} catch (e) {
			errorMessage = e.message;
		} finally {
			disabled = false;
		}
	}
</script>

<svelte:head>
	<title>Copy My Roblox Item</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Copy My Roblox Item</h1>
			<p>
				Brings your own Roblox items over as RE:R items: accessories (hats, hair and the like) become RE:R 3D models,
				shirts, pants and t-shirts keep their picture. Only items made by the Roblox accounts set below can be copied.
			</p>
		</div>

		<div class="col-12 col-lg-8">
			<div class="card card-body mb-4">
				<h4>Your Roblox accounts</h4>
				{#if settingsError}<p class="err">{settingsError}</p>{/if}
				{#if settingsMessage}<p class="text-success">{settingsMessage}</p>{/if}
				<label for="creators">Roblox creators whose items may be copied</label>
				<input type="text" class="form-control" id="creators" bind:value={creators} disabled={!canEdit} placeholder="user:123456, group:7890" />
				<small class="text-muted">
					Your Roblox user id is the number in your profile link (roblox.com/users/<b>123456</b>/profile). Items made in a group need
					<code>group:</code> and the group's id.
				</small>

				<label for="api-key" class="mt-3">Roblox Open Cloud API key {hasApiKey ? "(saved)" : "(not set)"}</label>
				<input type="password" class="form-control" id="api-key" bind:value={apiKey} disabled={!canEdit} autocomplete="off"
					placeholder={hasApiKey ? "Leave empty to keep the saved key" : "Paste the key here"} />
				<small class="text-muted">
					Roblox only gives item files to signed-in requests. Make a key at create.roblox.com &rarr; Open Cloud &rarr; API Keys,
					on the account that made the items, with the <b>Legacy Assets</b> read permission. It stays on this server and is
					never shown again.
				</small>
				{#if canEdit}
					<div class="mt-3">
						<button class="btn btn-primary" on:click={() => saveSettings()}>Save</button>
						{#if hasApiKey}
							<button class="btn btn-outline-danger ml-2" on:click={() => saveSettings(true)}>Remove the key</button>
						{/if}
					</div>
				{:else}
					<p class="mt-2 text-muted">Only the site owner can change these.</p>
				{/if}
			</div>

			<div class="card card-body">
				<h4>Copy an item</h4>
				{#if errorMessage}<p class="err">{errorMessage}</p>{/if}
				{#if created}
					<p class="text-success">Made "{created.name}" ({created.type}).</p>
					<p>
						<a href={`/catalog/${created.assetId}/--`}>View on site</a> &middot;
						<a use:link href={`/admin/product/update?assetId=${created.assetId}`}>Update Product</a>
					</p>
				{/if}
				<label for="item">Roblox link or id</label>
				<input type="text" class="form-control" id="item" bind:value={item} {disabled} placeholder="https://www.roblox.com/catalog/123456/My-Hat" />
				<div class="row mt-3">
					<div class="col-6">
						<label for="price-tix">Tix price (optional)</label>
						<input type="text" class="form-control" id="price-tix" bind:value={priceTix} {disabled} />
					</div>
					<div class="col-6">
						<Permission p="SetRobuxPrice">
							<label for="price">Rebux price (optional)</label>
							<input type="text" class="form-control" id="price" bind:value={priceRebux} {disabled} />
						</Permission>
					</div>
				</div>
				<div class="form-check mt-3">
					<input class="form-check-input" type="checkbox" id="for-sale" bind:checked={isForSale} {disabled} />
					<label class="form-check-label" for="for-sale">For sale</label>
				</div>
				<div class="form-check">
					<input class="form-check-input" type="checkbox" id="force" bind:checked={force} {disabled} />
					<label class="form-check-label" for="force">Make it again (even if it was already copied)</label>
				</div>
				<div class="mt-3">
					<button class="btn btn-success" {disabled} on:click={copyItem}>{disabled ? "Copying..." : "Copy"}</button>
				</div>
			</div>
		</div>

		<div class="col-12 col-lg-4">
			<div class="card card-body">
				<h5>If an accessory won't copy</h5>
				<p class="mb-1">Newer Roblox meshes can be compressed in a way RE:R can't read. Then:</p>
				<ol class="pl-3">
					<li>In Roblox Studio, insert your accessory (Toolbox &rarr; Inventory &rarr; My Creations).</li>
					<li>Right-click it &rarr; <b>Export Selection</b> (.obj).</li>
					<li>Open it in Blender, then File &rarr; Export &rarr; glTF 2.0 (.glb).</li>
					<li>Upload it with <a use:link href="/admin/asset/create">Create Item</a>.</li>
				</ol>
			</div>
		</div>
	</div>
</Main>

<style>
	p.err {
		color: red;
	}
</style>
