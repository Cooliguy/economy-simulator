<script lang="ts">
	import Main from "../components/templates/Main.svelte";
</script>

<svelte:head>
	<title>Staff Reference</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Staff Reference</h1>
			<p>Quick reference for Retro Economy: Redux (RE:R) staff.</p>

			<h3 class="mt-4">Currencies</h3>
			<ul>
				<li><strong>Tix</strong> are the everyday currency. Players earn them by playing games (per minute connected to a live game server, with per-session and daily caps), from a small daily login bonus, and creators earn Tix once per unique visitor per day to their games.</li>
				<li><strong>Rebux</strong> are rare and event-only. Nobody receives Rebux automatically. Award them with <a href="/admin/events/grant-robux">Grant Event Rebux</a>; every grant is written to the audit log.</li>
				<li>There is no Tix/Robux exchange.</li>
				<li>Username changes and group creation cost Tix.</li>
			</ul>

			<h3 class="mt-4">Catalog</h3>
			<ul>
				<li>Players sell their own creations (clothing, UGC, game passes) for Tix.</li>
				<li>Pricing anything in Rebux requires the owner or the <code>SetRobuxPrice</code> permission.</li>
				<li>Releasing limited items requires the owner or the <code>MakeItemLimited</code> permission.</li>
			</ul>

			<h3 class="mt-4">Moderation</h3>
			<ul>
				<li>Automated systems never ban on their own. They create a review flag; a human decides.</li>
				<li>Banned players can appeal from the ban notice page (one open appeal at a time; after a denial they can appeal the same ban again in 7 days). Review them under <a href="/admin/appeals">Ban Appeals</a>.</li>
				<li>The anti-cheat and the text filter never ban automatically. They add accounts to the <a href="/admin/moderation/flags">Review Queue</a> for a human decision.</li>
				<li>Raw IP addresses are never stored or shown. Rate limits and alt-detection use salted, keyed hashes only.</li>
			</ul>
		</div>
	</div>
</Main>
