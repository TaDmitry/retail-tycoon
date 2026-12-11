import { LandingPage } from '@/widgets/home/Landing';

export default async function HomePage({ searchParams }: PageProps<'/[locale]'>) {
	const preview = process.env.NODE_ENV === 'development' ? (await searchParams).landing : undefined;

	return <LandingPage preview={preview} />;
}
